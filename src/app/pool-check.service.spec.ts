import { TestBed } from '@angular/core/testing';
import { CheckResult, PoolCheckService, fillingText, shortCall, tokenMint } from './pool-check.service';
import { MeteoraService } from './meteora.service';
import { TokenRiskService } from './token-risk.service';
import { UiPrefsStore } from './ui-prefs.store';
import { ShapeReport } from './tp-row';

// Made-up, address-shaped strings (base58 alphabet), never real addresses.
const POOL = 'FakePoo1111111111111111111111111111111111111';
const POOL2 = 'FakePoo2222222222222222222222222222222222222';
const MINT = 'FakeMint111111111111111111111111111111111111';
const SOL = 'So11111111111111111111111111111111111111112';
const SHAPE_LOG_KEY = 'lp-close-advisor-shape-log';
const TAB_KEY = 'lp-close-advisor-tab';

const summary = (address = POOL, tvl = 50_000, volume24h = 500_000) => ({
  address, name: 'FAKE-SOL', tokenX: 'FAKE', tokenY: 'SOL', tokenXMint: MINT, tokenYMint: SOL, binStep: 100, baseFeePct: 2, tvl, volume24h,
});

describe('PoolCheckService', () => {
  let svc: PoolCheckService;
  let savedTab: string | null;

  beforeEach(() => {
    spyOn(window, 'fetch').and.callFake((async () => new Response('[]', { status: 200 })) as typeof fetch);
    localStorage.removeItem(SHAPE_LOG_KEY);
    savedTab = localStorage.getItem(TAB_KEY);
    svc = TestBed.inject(PoolCheckService);
  });

  afterEach(() => {
    localStorage.removeItem(SHAPE_LOG_KEY);
    if (savedTab === null) localStorage.removeItem(TAB_KEY);
    else localStorage.setItem(TAB_KEY, savedTab);
  });

  it('helpers: the fill-in line, short call labels and the non-SOL token', () => {
    expect(fillingText({ holders: true, st: true, gmgn: true })).toBe('holders, Solana Tracker and GMGN');
    expect(fillingText({ st: true, gmgn: true })).toBe('Solana Tracker and GMGN');
    expect(fillingText({ gmgn: true })).toBe('GMGN');
    expect(fillingText({})).toBe('the rest');
    expect(['Go', 'Caution', 'Skip', 'Hold'].map(shortCall)).toEqual(['Open', 'Wait', 'Skip', 'Hold']);
    expect(tokenMint({ tokenXMint: MINT, tokenYMint: SOL })).toBe(MINT);
    expect(tokenMint({ tokenXMint: SOL, tokenYMint: MINT })).toBe(MINT);
  });

  it('a typed address that is not a Solana address is refused, nothing runs', async () => {
    const detail = spyOn(TestBed.inject(MeteoraService), 'poolDetail');
    svc.checkInput = 'not an address';
    await svc.poolCheck();
    expect(svc.checkMessage()).toContain("That isn't a Solana address");
    expect(svc.checkBusy()).toBeFalse();
    expect(detail).not.toHaveBeenCalled();
  });

  it('a token with no Meteora pool says so and clears the previous result and choices', async () => {
    const meteora = TestBed.inject(MeteoraService);
    spyOn(meteora, 'poolDetail').and.resolveTo(undefined);
    spyOn(meteora, 'poolsForToken').and.resolveTo([]);
    svc.checkChoices.set([summary()]);
    svc.checkResult.set({ name: 'OLD' } as CheckResult);
    svc.pickedPool.set(POOL);
    await svc.quickCheck(`  ${MINT}  `);
    expect(svc.checkInput).toBe(`  ${MINT}  `);
    expect(meteora.poolsForToken).toHaveBeenCalledWith(MINT);
    expect(svc.checkMessage()).toBe('No Meteora DLMM pool found for that address.');
    expect(svc.checkChoices()).toEqual([]);
    expect(svc.checkResult()).toBeUndefined();
    expect(svc.pickedPool()).toBe('');
    expect(svc.checkBusy()).toBeFalse();
  });

  it('several pools: ranked by fee yield, and the best is picked and checked through the shared SOL price', async () => {
    const meteora = TestBed.inject(MeteoraService);
    spyOn(meteora, 'poolDetail').and.resolveTo(undefined);
    spyOn(meteora, 'poolsForToken').and.resolveTo([summary(POOL, 50_000, 100_000), summary(POOL2, 50_000, 900_000)]);
    spyOn(TestBed.inject(TokenRiskService), 'shouldCheck').and.returnValue(false);
    const asked: string[] = [];
    svc.connect({
      solUsd: async () => (asked.push('sol'), 0),
      heldMint: () => false,
      share: (keys, _now, start) => (asked.push(`share:${keys.join(',')}`), { result: start(), shared: false }),
      showLog: () => undefined,
      marketPrice: async () => undefined,
    });
    svc.checkInput = MINT;
    await svc.poolCheck();
    expect(svc.rankedChoices()[0].pool.address).toBe(POOL2);
    expect(svc.pickedPool()).toBe(POOL2);
    expect(asked).toEqual([`share:${POOL2},${MINT}`, 'sol']);
    // No SOL price: the check stops with a message, and nothing is left running.
    expect(svc.checkMessage()).toContain('Could not get the SOL price');
    expect(svc.checkBusy()).toBeFalse();
    expect(svc.userChecks()).toBe(0);
    expect(svc.checkingPool()).toBe('');
    expect(svc.checkingName()).toBe('FAKE-SOL');
  });

  it('the quick view: short calls, warnings and whether it is still filling in', () => {
    expect(svc.quickView()).toBeUndefined();
    const call = (c: string) => ({ call: c, reasons: [] });
    svc.checkResult.set({
      name: 'FAKE-SOL',
      solUsd: 150,
      mcap: 1_000_000,
      a: { holding: { poolAddress: POOL, tokenXMint: MINT, tokenYMint: SOL, binStep: 100 }, pool: { baseFeePct: 2, tvl: 40_000 } },
      calls: { quick: { ...call('Go'), gainPct: 1.2 }, hold: { ...call('Caution'), pProfit: 0.6 } },
      rug: { level: 'High' },
      gmgn: { state: 'missing' },
      filling: { holders: false, gmgn: true },
      ranges: { hold: { dropPct: 12 }, holdMin: 120 },
    } as unknown as CheckResult);
    const q = svc.quickView()!;
    expect(q.name).toBe('FAKE-SOL');
    expect(q.pool).toBe(POOL);
    expect(q.mint).toBe(MINT);
    expect(q.feePct).toBe(2);
    expect(q.tvl).toBe(40_000);
    expect(q.quick).toEqual({ call: 'Open', gainPct: 1.2 });
    expect(q.hold).toEqual({ call: 'Wait', pProfit: 0.6 });
    expect(q.rangeDropPct).toBe(12);
    expect(q.warnings).toEqual(['Rug risk High', 'Made without GMGN data']);
    expect(q.filling).toBeTrue();
  });

  it('Full check opens the Pool check tab', () => {
    const ui = TestBed.inject(UiPrefsStore);
    ui.setTab('positions');
    svc.openFullCheck();
    expect(ui.tab()).toBe('check');
  });

  it('shape log: a switch suggestion is logged once per pool per hour, kept in this browser, and counted', () => {
    const report = (switchTo?: string) => ({ current: 'Spot', results: [], advice: { current: 'Spot', switchTo } }) as unknown as ShapeReport;
    const x = { ratios: [0.99], othersSol: [1], valueSol: 1, binStep: 100, lpFeePct: 1, solUsd: 150 };
    const t = Date.now();
    svc.logShape(POOL, 'FAKE-SOL', report(), x, t);
    expect(svc.shapeLog()).toEqual([]);
    svc.logShape(POOL, 'FAKE-SOL', report('Curve'), x, t);
    svc.logShape(POOL, 'FAKE-SOL', report('Bid-Ask'), x, t + 30 * 60_000);
    svc.logShape(POOL2, 'FAKE2-SOL', report('Curve'), x, t);
    expect(svc.shapeLog().map((e) => [e.pool, e.suggested])).toEqual([[POOL, 'Curve'], [POOL2, 'Curve']]);
    expect(JSON.parse(localStorage.getItem(SHAPE_LOG_KEY)!).length).toBe(2);
    expect(svc.shapeRecord()).toEqual({ scored: 0, right: 0, waiting: 2 });
  });

  it('GMGN retries: nothing waiting, nothing runs', async () => {
    const run = spyOn(svc, 'runCheck');
    await svc.gmgnRetryTick();
    expect(run).not.toHaveBeenCalled();
    expect(svc.gmgnRetries.size).toBe(0);
  });
});
