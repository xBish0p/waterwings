import { DestroyRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { HIDDEN_REFRESH_MS, PositionsRefreshService, RefreshHost } from './positions-refresh.service';
import { PositionsStore } from './positions.store';
import { AlertsStore } from './alerts.store';
import { SettingsService } from './settings.service';
import { JournalService } from './journal.service';
import { Assessment, TrackedWallet } from './models';

// Made-up, address-shaped strings (base58 alphabet), never real addresses.
const WALLET = 'FakeWa11et11111111111111111111111111111111111';
const POOL = 'FakePoo1111111111111111111111111111111111111';
const MINT = 'FakeMint111111111111111111111111111111111111';
const SOL = 'So11111111111111111111111111111111111111112';

const card = (verdict: 'Close' | 'Watch' | 'Hold'): Assessment =>
  ({
    holding: {
      wallet: { address: WALLET, label: 'Test wallet', hawkfi: false },
      poolAddress: POOL, tokenX: 'FAKE', tokenY: 'SOL', tokenXMint: MINT, tokenYMint: SOL,
      binStep: 100, balancesUsd: 100, unclaimedFeesUsd: 0, totalDepositUsd: 100, pnlUsd: 0, pnlPct: 0, feePerTvl24h: 0,
      positions: ['FakePos11111111111111111111111111111111111111'], positionsOutOfRange: [], pnlReliable: true,
    },
    risks: [],
    verdict,
    reasons: verdict === 'Close' ? [{ criterion: 'Volume', level: 'Close', text: 'Volume faded' }] : [],
  }) as unknown as Assessment;

describe('PositionsRefreshService', () => {
  let settings: SettingsService;
  // The settings save effect writes to this key; put back what was there so no made-up wallet or
  // threshold reaches a later spec (App's smoke spec would start a real refresh with it).
  let savedSettings: string | null;

  beforeEach(() => {
    savedSettings = localStorage.getItem('lp-close-advisor');
    spyOn(window, 'fetch').and.callFake((async () => new Response('[]', { status: 200 })) as typeof fetch);
    settings = TestBed.inject(SettingsService);
    settings.wallets.set([]);
  });

  // Leave no made-up wallets behind (PersonalService reads them on a delayed load).
  afterEach(() => {
    settings.wallets.set([]);
    if (savedSettings === null) localStorage.removeItem('lp-close-advisor');
    else localStorage.setItem('lp-close-advisor', savedSettings);
  });

  it('loads the runs after the peaks: the one-time peak migration clears stored runs first', () => {
    localStorage.removeItem('lp-close-advisor-peaks-v3');
    localStorage.setItem('lp-close-advisor-runs', JSON.stringify({ at: Date.now(), starts: [['card', 1]], held: ['card'] }));
    const svc = TestBed.inject(PositionsRefreshService) as any;
    expect(localStorage.getItem('lp-close-advisor-peaks-v3')).toBe('1');
    expect(svc.runStarts.size).toBe(0);
    expect(svc.heldLast.size).toBe(0);
  });

  it('keeps fresh runs across a reload once the migrations have run', () => {
    TestBed.inject(PositionsStore);
    localStorage.setItem('lp-close-advisor-runs', JSON.stringify({ at: Date.now(), starts: [['card', 1]], held: ['card'] }));
    const svc = TestBed.inject(PositionsRefreshService) as any;
    expect([...svc.runStarts]).toEqual([['card', 1]]);
    expect([...svc.heldLast]).toEqual(['card']);
    localStorage.removeItem('lp-close-advisor-runs');
  });

  describe('first run (fake timers)', () => {
    // The clock is faked after the services are made, so only the timers start() creates are fake.
    // Tear the injector down while the clock is still fake, so start()'s timers are cleared with the
    // fake clearInterval (not the real one with fake ids).
    afterEach(() => {
      TestBed.resetTestingModule();
      jasmine.clock().uninstall();
    });

    it('refreshes once after start, then on the refresh and live timers', () => {
      settings.wallets.set([{ address: WALLET, label: 'Test wallet', hawkfi: false } as TrackedWallet]);
      settings.thresholds.update((t) => ({ ...t, refreshSeconds: 60, liveVolumeSeconds: 20 }));
      const svc = TestBed.inject(PositionsRefreshService);
      jasmine.clock().install();
      const order: string[] = [];
      spyOn(svc, 'analyze').and.callFake(async () => void order.push('analyze'));
      spyOn(svc, 'liveTick').and.callFake(async () => void order.push('live'));
      const host: RefreshHost = { positionTps: async () => undefined, posModels: new Map() };
      TestBed.runInInjectionContext(() => svc.start(host, TestBed.inject(DestroyRef)));
      // Nothing runs inside the constructor: the first refresh waits for the next task.
      expect(order).toEqual([]);
      TestBed.tick();
      jasmine.clock().tick(0);
      expect(order).toEqual(['analyze']);
      jasmine.clock().tick(20_000);
      expect(order).toEqual(['analyze', 'live']);
      jasmine.clock().tick(40_000);
      // At 60 s both are due: the refresh timer was created first, so it fires first (as in App before).
      expect(order).toEqual(['analyze', 'live', 'live', 'analyze', 'live']);
    });

    it('no wallets: no first refresh', () => {
      const svc = TestBed.inject(PositionsRefreshService);
      jasmine.clock().install();
      const analyze = spyOn(svc, 'analyze').and.resolveTo();
      TestBed.runInInjectionContext(() => svc.start({ positionTps: async () => undefined, posModels: new Map() }, TestBed.inject(DestroyRef)));
      jasmine.clock().tick(0);
      expect(analyze).not.toHaveBeenCalled();
    });
  });

  it('while the tab is hidden, a job runs at most once per its slower pace', () => {
    const svc = TestBed.inject(PositionsRefreshService);
    const hidden = spyOnProperty(document, 'hidden').and.returnValue(false);
    expect(svc.whenDue('analyze', HIDDEN_REFRESH_MS)).toBeTrue();
    hidden.and.returnValue(true);
    expect(svc.whenDue('analyze', HIDDEN_REFRESH_MS)).toBeFalse();
    expect(svc.whenDue('other', HIDDEN_REFRESH_MS)).toBeTrue();
  });

  it('notifies once when a card newly turns Close (not on first sight)', () => {
    const svc = TestBed.inject(PositionsRefreshService) as any;
    const notify = spyOn(TestBed.inject(AlertsStore), 'notify');
    svc.assessments.set([card('Close')]);
    svc.notifyNewCloses();
    expect(notify).not.toHaveBeenCalled();
    svc.assessments.set([card('Watch')]);
    svc.notifyNewCloses();
    svc.assessments.set([card('Close')]);
    svc.notifyNewCloses();
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.calls.mostRecent().args.slice(1, 4)).toEqual(['close', 'Close FAKE-SOL', 'Volume faded']);
  });

  it('a manual card holds back a PnL jump the money does not back up, then takes it on the next read', () => {
    const svc = TestBed.inject(PositionsRefreshService) as any;
    const h = (pnlPct: number, balancesUsd: number) => ({ ...card('Hold').holding, pnlPct, balancesUsd, totalDepositUsd: 100 });
    expect(svc.guardManualPnl(h(1, 101)).pnlPct).toBe(1);
    // +27% with the value unchanged: held back once.
    expect(svc.guardManualPnl(h(27, 101)).pnlPct).toBe(1);
    expect(svc.guardManualPnl(h(27, 101)).pnlPct).toBe(27);
  });

  it('marks a card waiting for recovery, kept across reloads', () => {
    const svc = TestBed.inject(PositionsRefreshService);
    const store = TestBed.inject(PositionsStore);
    localStorage.removeItem(store.waitingKey);
    svc.toggleWaiting('row');
    expect(store.waitingRows().has('row')).toBeTrue();
    expect(JSON.parse(localStorage.getItem(store.waitingKey)!)).toEqual(['row']);
    svc.toggleWaiting('row');
    expect(store.waitingRows().has('row')).toBeFalse();
    localStorage.removeItem(store.waitingKey);
  });

  it('the model watch re-assesses once on start (a no-op before the first refresh)', () => {
    const svc = TestBed.inject(PositionsRefreshService);
    TestBed.inject(JournalService);
    const reassess = spyOn(svc, 'reassess').and.callThrough();
    TestBed.runInInjectionContext(() => svc.start({ positionTps: async () => undefined, posModels: new Map() }, TestBed.inject(DestroyRef)));
    TestBed.tick();
    expect(reassess).toHaveBeenCalledTimes(1);
    expect(svc.assessments()).toEqual([]);
  });
});
