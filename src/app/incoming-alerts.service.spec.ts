import { TestBed } from '@angular/core/testing';
import { IncomingAlertsService } from './incoming-alerts.service';
import { TingAlert, TingService, TingStatus } from './ting.service';
import { MeteoraService } from './meteora.service';
import { PoolCheckService } from './pool-check.service';
import { PositionsRefreshService } from './positions-refresh.service';
import { SettingsService } from './settings.service';
import { AlertsStore } from './alerts.store';
import { UiPrefsStore } from './ui-prefs.store';
import { Assessment } from './models';
import { EntryVerdict } from './poolcheck';

// Made-up, address-shaped strings, never real addresses.
const POOL = 'FakePoo1111111111111111111111111111111111111';
const POOL2 = 'FakePoo2222222222222222222222222222222222222';
const MINT = 'FakeMint111111111111111111111111111111111111';
const SOL = 'So11111111111111111111111111111111111111112';
const KEYS = ['lp-close-advisor-ting-seen', 'lp-close-advisor-smartlp-seen', 'lp-close-advisor-ting-results', 'lp-close-advisor-tab', 'lp-close-advisor'];

const summary = (address = POOL) => ({ address, name: 'FAKE-SOL', tokenX: 'FAKE', tokenY: 'SOL', tokenXMint: MINT, tokenYMint: SOL, binStep: 100, baseFeePct: 2, tvl: 1, volume24h: 1 });
const alert = (id: number, addresses: { address: string; kind: 'pool' | 'token' }[], extra: Partial<TingAlert> = {}): TingAlert => ({
  id, t: Date.now(), text: '🔥 FAKE (FAKE)', urls: [], addresses: addresses.map((a) => ({ ...a, from: 'test' })), ...extra,
});
const status = (alerts: TingAlert[], smart: TingAlert[] = []): TingStatus => ({ state: 'connected', enabled: true, alerts, smartLp: { state: 'connected', enabled: true, alerts: smart } });
const held = (): Assessment =>
  ({
    holding: {
      wallet: { address: 'W', label: 'W', hawkfi: false }, poolAddress: POOL, tokenX: 'FAKE', tokenY: 'SOL', tokenXMint: MINT, tokenYMint: SOL,
      binStep: 100, balancesUsd: 100, unclaimedFeesUsd: 0, totalDepositUsd: 100, pnlUsd: 0, pnlPct: 0, feePerTvl24h: 0, positions: ['P'], positionsOutOfRange: [], pnlReliable: true,
    },
    risks: [], verdict: 'Hold', reasons: [],
  }) as unknown as Assessment;

describe('IncomingAlertsService', () => {
  let saved: Map<string, string | null>;
  let svc: IncomingAlertsService;
  let ting: TingService;
  let pc: PoolCheckService;
  let meteora: MeteoraService;

  beforeEach(() => {
    spyOn(window, 'fetch').and.callFake((async () => new Response('[]', { status: 200 })) as typeof fetch);
    saved = new Map(KEYS.map((k) => [k, localStorage.getItem(k)]));
    for (const k of KEYS.slice(0, 3)) localStorage.removeItem(k);
    svc = TestBed.inject(IncomingAlertsService);
    ting = TestBed.inject(TingService);
    pc = TestBed.inject(PoolCheckService);
    meteora = TestBed.inject(MeteoraService);
  });

  afterEach(() => {
    TestBed.resetTestingModule();
    for (const [k, v] of saved) {
      if (v === null) localStorage.removeItem(k);
      else localStorage.setItem(k, v);
    }
  });

  it('the reader state in words, and its two switches', async () => {
    ting.status.set({ state: 'unavailable', enabled: false, alerts: [] });
    expect(svc.tingState()).toBe('journal server not running');
    ting.status.set({ state: 'connected', enabled: false, alerts: [] });
    expect(svc.tingState()).toBe('off');
    ting.status.set({ state: 'not-signed-in', enabled: true, alerts: [] });
    expect(svc.tingState()).toBe('not signed in');
    ting.status.set({ state: 'connected', enabled: true, alerts: [], smartLp: { state: 'connected', enabled: false, alerts: [] } });
    expect(svc.tingState()).toBe('connected');
    const en = spyOn(ting, 'setEnabled').and.resolveTo();
    const sm = spyOn(ting, 'setSmartLp').and.resolveTo();
    await svc.toggleTing();
    await svc.toggleSmartLp();
    expect(en).toHaveBeenCalledWith(false);
    expect(sm).toHaveBeenCalledWith(true);
  });

  it("an alert's name: Smart LP pool name without the quote token, or the Ting name", () => {
    const s = svc.alertName(alert(1, [], { source: 'smartlp', smart: { name: 'FAKE - Wrapped SOL', walletCount: 1 } as never }));
    expect(s).toEqual({ icon: '🧠', name: 'FAKE', title: 'Smart LP alert: 1 proven wallet LPing here' });
    expect(svc.alertName(alert(2, [])).title).toBe('Ting volume alert');
  });

  it('first poll only marks alerts seen; the next checks new ones newest first, skipping expired ones, and empties the queue', async () => {
    const now = Date.now();
    const handled: number[] = [];
    spyOn(svc, 'handleTingAlert').and.callFake(async (a: TingAlert) => void handled.push(a.id));
    spyOn(ting, 'refresh').and.resolveTo(status([{ ...alert(1, []), t: now }]));
    await svc.tingTick();
    expect(handled).toEqual([]);
    expect(localStorage.getItem('lp-close-advisor-ting-seen')).toBe('1');

    (ting.refresh as jasmine.Spy).and.resolveTo(
      status([{ ...alert(1, []), t: now }, { ...alert(2, []), t: now - 60_000 }, { ...alert(3, []), t: now - 30_000 }, { ...alert(4, []), t: now - 60 * 60_000 }]),
    );
    await svc.tingTick();
    // 1 was seen before but has no result: the once-per-load backfill takes it first. Then the new ones,
    // newest first (3 before 2); 4 is older than the 5-minute cutoff.
    expect(handled).toEqual([1, 3, 2]);
    expect(localStorage.getItem('lp-close-advisor-ting-seen')).toBe('4');
    expect(svc.bgQueued().size).toBe(0);
  });

  it('missed alerts are backfilled once per page load, only those without a result', async () => {
    const now = Date.now();
    localStorage.setItem('lp-close-advisor-ting-seen', '3');
    svc.tingResults.set(new Map([[2, { note: 'done' }]]));
    const handled: number[] = [];
    spyOn(svc, 'handleTingAlert').and.callFake(async (a: TingAlert) => void handled.push(a.id));
    spyOn(ting, 'refresh').and.resolveTo(status([{ ...alert(1, []), t: now - 2 * 60_000 }, { ...alert(2, []), t: now - 60_000 }, { ...alert(3, []), t: now }]));
    await svc.tingTick();
    expect(handled).toEqual([3, 1]);
    await svc.tingTick();
    expect(handled).toEqual([3, 1]);
  });

  it('Smart LP alerts are skipped while their topic is off', async () => {
    localStorage.setItem('lp-close-advisor-smartlp-seen', '0');
    const handled: number[] = [];
    spyOn(svc, 'handleTingAlert').and.callFake(async (a: TingAlert) => void handled.push(a.id));
    const st = status([], [alert(5, [], { source: 'smartlp' })]);
    st.smartLp!.enabled = false;
    spyOn(ting, 'refresh').and.resolveTo(st);
    await svc.tingTick();
    expect(handled).toEqual([]);
  });

  it('alerts about the same pool share one check; the result is kept (not pending) in this browser', async () => {
    spyOn(meteora, 'poolDetail').and.resolveTo({ summary: summary(), stats: {} } as never);
    let finish!: (v: EntryVerdict) => void;
    const run = spyOn(pc, 'runCheck').and.returnValue(new Promise<EntryVerdict>((r) => (finish = r)));
    const a = svc.handleTingAlert(alert(1, [{ address: POOL, kind: 'pool' }]));
    const b = svc.handleTingAlert(alert(2, [{ address: POOL, kind: 'pool' }]));
    await new Promise((r) => setTimeout(r));
    expect(svc.tingPending()).toEqual(new Set([1, 2]));
    finish({ call: 'Caution', reasons: [] } as unknown as EntryVerdict);
    await Promise.all([a, b]);
    expect(run).toHaveBeenCalledTimes(1);
    expect(svc.tingResults().get(1)).toEqual(jasmine.objectContaining({ pool: POOL, call: 'Caution' }));
    expect(svc.tingResults().get(2)?.sharedFrom).toBeDefined();
    expect(svc.tingPending().size).toBe(0);
    const stored = new Map(JSON.parse(localStorage.getItem('lp-close-advisor-ting-results')!));
    expect([...stored.keys()]).toEqual([1, 2]);
    // Within the reuse window a later alert shares the finished check too.
    await svc.handleTingAlert(alert(3, [{ address: POOL, kind: 'pool' }]));
    expect(run).toHaveBeenCalledTimes(1);
    expect(svc.tingResults().get(3)?.sharedFrom).toBeDefined();
  });

  it("a Smart LP alert whose wallet count changed checks again within the window", async () => {
    spyOn(meteora, 'poolDetail').and.resolveTo({ summary: summary(), stats: {} } as never);
    const run = spyOn(pc, 'runCheck').and.resolveTo({ call: 'Skip', reasons: [] } as unknown as EntryVerdict);
    const smart = (id: number, walletCount: number) => alert(id, [{ address: POOL, kind: 'pool' }], { source: 'smartlp', smart: { name: 'FAKE', walletCount } as never });
    await svc.handleTingAlert(smart(1, 2));
    await svc.handleTingAlert(smart(2, 2));
    expect(run).toHaveBeenCalledTimes(1);
    await svc.handleTingAlert(smart(3, 3));
    expect(run).toHaveBeenCalledTimes(2);
    expect((run.calls.mostRecent().args[1] as { source?: string }).source).toBe('smartlp');
  });

  it('an Open from a background check notifies, tagged ting', async () => {
    spyOn(meteora, 'poolDetail').and.resolveTo({ summary: summary(POOL2), stats: {} } as never);
    spyOn(pc, 'runCheck').and.resolveTo({ call: 'Go', reasons: ['busy'] } as unknown as EntryVerdict);
    const notify = spyOn(TestBed.inject(AlertsStore), 'notify');
    await svc.handleTingAlert(alert(1, [{ address: POOL2, kind: 'pool' }]));
    expect(notify).toHaveBeenCalledWith(`ting:${POOL2}`, 'returning', 'Ting: FAKE-SOL looks like an Open', 'busy', 'ting');
  });

  it('no pool yet: says when it looks again, and the next due tick looks again', async () => {
    spyOn(meteora, 'poolDetail').and.resolveTo(undefined);
    spyOn(meteora, 'poolsForToken').and.resolveTo([]);
    spyOn(svc as any, 'dlmmPoolViaGecko').and.resolveTo(undefined);
    await svc.handleTingAlert({ ...alert(1, [{ address: MINT, kind: 'token' }]), t: Date.now() - 3 * 60_000 });
    expect(svc.tingResults().get(1)?.noPool?.tries).toBe(1);
    expect(svc.tingResults().get(1)?.noPool?.retryAt).toBeLessThan(Date.now());
    const handle = spyOn(svc, 'handleTingAlert').and.resolveTo();
    spyOn(ting, 'refresh').and.resolveTo(status([]));
    await svc.tingTick();
    expect(handle).toHaveBeenCalledWith(jasmine.objectContaining({ id: 1 }), 1);
    expect(svc.bgRetrying()).toBe(1);
  });

  it('an alert about a pool you hold: no check, on the card (Smart LP info too)', async () => {
    TestBed.inject(PositionsRefreshService).assessments.set([held()]);
    const run = spyOn(pc, 'runCheck');
    const push = spyOn(TestBed.inject(AlertsStore), 'pushAlert');
    await svc.handleTingAlert(alert(1, [{ address: POOL, kind: 'pool' }], { source: 'smartlp', smart: { name: 'FAKE', walletCount: 2 } as never }));
    expect(run).not.toHaveBeenCalled();
    expect(svc.tingResults().get(1)?.heldSkip).toBeTrue();
    expect(svc.heldSmart().get(POOL)).toBeDefined();
    expect(push).toHaveBeenCalled();
    expect(svc.heldMint(MINT)).toBeTrue();
    expect(svc.heldMint(undefined)).toBeFalse();
    TestBed.inject(SettingsService).thresholds.update((t) => ({ ...t, skipHeldAlerts: 0 }));
    spyOn(meteora, 'poolDetail').and.resolveTo({ summary: summary(), stats: {} } as never);
    run.and.resolveTo({ call: 'Skip', reasons: [] } as unknown as EntryVerdict);
    await svc.handleTingAlert(alert(2, [{ address: POOL, kind: 'pool' }]));
    expect(run).toHaveBeenCalledTimes(1);
    TestBed.inject(PositionsRefreshService).assessments.set([]);
  });

  it('"check now" runs the alert\'s pool as your own check on the Pool check tab', () => {
    const check = spyOn(pc, 'poolCheck').and.resolveTo();
    svc.tingResults.set(new Map([[7, { pool: POOL }]]));
    svc.checkAlertNow(7);
    expect(TestBed.inject(UiPrefsStore).tab()).toBe('check');
    expect(pc.checkInput).toBe(POOL);
    expect(check).toHaveBeenCalledTimes(1);
    svc.checkAlertNow(99);
    expect(check).toHaveBeenCalledTimes(1);
  });
});
