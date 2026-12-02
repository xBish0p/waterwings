import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { CheckActions } from './check-actions.service';
import { PoolCheckService } from './pool-check.service';
import { ChecksFeedStore } from './checks-feed.store';
import { UiPrefsStore } from './ui-prefs.store';

describe('CheckActions', () => {
  const POOL = 'FakePoo1111111111111111111111111111111111111';
  const MINT = 'FakeMint111111111111111111111111111111111111';
  const plan = { depositSol: 2, bins: 40, shape: 'Curve', binStep: 100 };

  function make(busy = false) {
    const pc = {
      checkBusy: signal(busy),
      checkResult: signal<unknown>({ a: { holding: { poolAddress: 'OtherPool' } } }),
      checkInput: '',
      checkDepositSol: 1,
      checkBins: 60,
      checkShape: 'Spot',
      poolCheck: jasmine.createSpy('poolCheck').and.resolveTo(),
    };
    const queue: { latest: any }[] = [];
    const feed = {
      recentChecks: signal([{ latest: { id: 'o1', pool: POOL, mint: MINT, verdict: 'Go', calls: { quick: 'Go', hold: 'Go' } } }]),
      markOpensSeen: jasmine.createSpy('markOpensSeen'),
      logOpen: signal<ReadonlySet<string>>(new Set()),
      showLog: jasmine.createSpy('showLog'),
      queuedRecheck: signal(0),
      queueRecheck: (r: { latest: any }) => {
        queue.push(r);
        feed.queuedRecheck.set(queue.length);
      },
      nextRecheck: () => {
        const n = queue.shift();
        feed.queuedRecheck.set(queue.length);
        return n;
      },
    };
    const ui = { setTab: jasmine.createSpy('setTab') };
    TestBed.configureTestingModule({
      providers: [
        { provide: PoolCheckService, useValue: pc },
        { provide: ChecksFeedStore, useValue: feed },
        { provide: UiPrefsStore, useValue: ui },
      ],
    });
    return { actions: TestBed.inject(CheckActions), pc, feed, ui };
  }

  it('opening a check: its token’s Opens seen, the inputs back in the form, its log row open and highlighted', () => {
    const { actions, pc, feed, ui } = make();
    actions.openCheck({ id: 'c1', pool: POOL, mint: MINT, plan });
    expect(feed.markOpensSeen).toHaveBeenCalledWith(['o1']);
    expect(ui.setTab).toHaveBeenCalledWith('check');
    expect(pc.checkResult()).toBeUndefined();
    expect(feed.showLog).toHaveBeenCalledWith(POOL, MINT);
    expect([pc.checkInput, pc.checkDepositSol, pc.checkBins, pc.checkShape]).toEqual([POOL, 2, 40, 'Curve']);
    expect(feed.logOpen().has('c1')).toBeTrue();
    expect(actions.revealed()).toBe('log-c1');
    expect(pc.poolCheck).not.toHaveBeenCalled();
  });

  it('a re-check runs at once, or waits its turn while a check runs', async () => {
    const free = make();
    free.actions.recheckRow({ latest: { pool: POOL } });
    expect(free.pc.poolCheck).toHaveBeenCalledTimes(1);
    expect(free.actions.revealed()).toBe('check-panel');
    TestBed.resetTestingModule();
    const busy = make(true);
    busy.actions.recheckRow({ latest: { pool: POOL } });
    expect(busy.pc.poolCheck).not.toHaveBeenCalled();
    expect(busy.feed.queuedRecheck()).toBe(1);
  });

  it('the drain runs a queued re-check once the running check is done', async () => {
    const { actions, pc, feed } = make(true);
    TestBed.runInInjectionContext(() => actions.startRecheckDrain());
    feed.queueRecheck({ latest: { pool: POOL } });
    TestBed.tick();
    expect(pc.poolCheck).not.toHaveBeenCalled();
    pc.checkBusy.set(false);
    TestBed.tick();
    expect(pc.poolCheck).toHaveBeenCalledTimes(1);
    expect(feed.queuedRecheck()).toBe(0);
  });
});
