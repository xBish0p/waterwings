import { DestroyRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { AppStartup } from './app-startup';
import { SettingsService } from '../settings.service';
import { UsageStore } from '../usage.store';
import { RhythmService } from '../rhythm.service';
import { RerangeService } from '../rerange.service';
import { PoolCheckService } from '../pool-check.service';
import { PositionsRefreshService } from '../positions-refresh.service';
import { AlertsStore } from '../alerts.store';
import { IncomingAlertsService } from '../incoming-alerts.service';
import { JournalService } from '../journal.service';
import { ChecksFeedStore } from '../checks-feed.store';
import { CardsStore } from '../cards.store';
import { CheckActions } from '../check-actions.service';
import { SellOffWatch } from '../sell-off-watch.service';
import { PerfService, TAB_NAMES } from '../perf';
import { UiPrefsStore } from '../ui-prefs.store';

/**
 * The start order (FR-1: timers keep their intervals and their order of first run), with fake timers.
 * Every owner's start and every timer's work is replaced by a spy that only records its name.
 */
describe('AppStartup', () => {
  let calls: string[];
  let destroyFns: (() => void)[];
  const TAB_KEY = 'lp-close-advisor-tab';
  let savedTab: string | null;

  beforeEach(() => {
    savedTab = localStorage.getItem(TAB_KEY);
    calls = [];
    destroyFns = [];
    spyOn(window, 'fetch').and.callFake((async () => new Response('[]', { status: 200 })) as typeof fetch);
    jasmine.clock().install();
    jasmine.clock().mockDate(new Date(Date.UTC(2026, 0, 31, 12)));
  });

  afterEach(() => {
    // Tear down what used the fake clock (App's timers, then the services), then the clock.
    destroyFns.forEach((fn) => fn());
    TestBed.resetTestingModule();
    jasmine.clock().uninstall();
    if (savedTab === null) localStorage.removeItem(TAB_KEY);
    else localStorage.setItem(TAB_KEY, savedTab);
  });

  function make() {
    const startup = TestBed.inject(AppStartup);
    const log = <T extends object>(obj: T, method: keyof T, name: string, value?: unknown) =>
      spyOn(obj, method as never).and.callFake((() => {
        calls.push(name);
        return value;
      }) as never);
    log(TestBed.inject(PoolCheckService), 'connect', 'check hooks');
    log(TestBed.inject(SettingsService), 'startExport', 'settings export');
    log(TestBed.inject(CheckActions), 'startRecheckDrain', 're-check drain');
    log(TestBed.inject(PositionsRefreshService), 'start', 'positions');
    spyOn(TestBed.inject(PositionsRefreshService), 'whenDue').and.returnValue(true);
    const usage = TestBed.inject(UsageStore);
    log(usage, 'pingJournal', 'journal ping', Promise.resolve());
    log(usage, 'startAutoRefresh', 'usage table');
    log(usage, 'logRecentUsage', 'usage log');
    log(TestBed.inject(RhythmService), 'refresh', 'rhythm', Promise.resolve());
    log(TestBed.inject(AlertsStore), 'start', 'close alarm');
    const sellOff = TestBed.inject(SellOffWatch);
    const realStart = sellOff.start.bind(sellOff);
    spyOn(sellOff, 'start').and.callFake((d: DestroyRef) => {
      calls.push('sell-off watch');
      realStart(d);
    });
    log(sellOff, 'tick', 'sell-off pass', Promise.resolve());
    log(TestBed.inject(RerangeService), 'score', 're-range score', Promise.resolve());
    log(TestBed.inject(PoolCheckService), 'gmgnRetryTick', 'GMGN retry', Promise.resolve());
    log(TestBed.inject(IncomingAlertsService), 'start', 'Ting alerts');
    log(TestBed.inject(JournalService), 'load', 'journal load', Promise.resolve());
    log(TestBed.inject(ChecksFeedStore), 'start', 'Pools feed');
    log(TestBed.inject(PoolCheckService), 'scoreShapes', 'shape score', Promise.resolve());
    log(TestBed.inject(CardsStore), 'startOpeningNew', 'open new cards');
    const destroyRef = { onDestroy: (fn: () => void) => (destroyFns.push(fn), () => undefined) } as unknown as DestroyRef;
    TestBed.runInInjectionContext(() => startup.start(destroyRef));
    return { startup };
  }

  it('starts each part in the order App did', () => {
    make();
    expect(calls).toEqual([
      'check hooks',
      'settings export',
      're-check drain',
      'positions',
      'journal ping',
      'usage table',
      'rhythm',
      'close alarm',
      'sell-off watch',
      're-range score',
      'Ting alerts',
      'journal load',
      'Pools feed',
      'shape score',
      'open new cards',
    ]);
  });

  it('keeps every timer at its interval, and their first runs in the same order', () => {
    make();
    calls = [];
    jasmine.clock().tick(15_000);
    expect(calls).toEqual(['sell-off pass']);
    calls = [];
    jasmine.clock().tick(15_000);
    // 30 s: the clock tick with its journal ping and the GMGN retries (and the 15 s sell-off pass).
    expect(calls.filter((c) => c !== 'sell-off pass')).toEqual(['journal ping', 'GMGN retry']);
    calls = [];
    jasmine.clock().tick(270_000);
    // 5 minutes: re-range scoring.
    expect(calls.filter((c) => c === 're-range score')).toEqual(['re-range score']);
    calls = [];
    jasmine.clock().tick(300_000);
    // 10 minutes: the usage log, the market rhythm, then shape scoring, in that order.
    expect(calls.filter((c) => ['usage log', 'rhythm', 'shape score'].includes(c))).toEqual(['usage log', 'rhythm', 'shape score']);
  });

  it('names slow renders after the open tab, and stops every timer when App goes', () => {
    make();
    const perf = TestBed.inject(PerfService);
    TestBed.inject(UiPrefsStore).setTab('check');
    expect(perf.renderLabel()).toBe(TAB_NAMES['check']);
    destroyFns.forEach((fn) => fn());
    destroyFns = [];
    expect(perf.renderLabel()).toBe('app');
    calls = [];
    jasmine.clock().tick(10 * 60_000);
    expect(calls).toEqual([]);
  });
});
