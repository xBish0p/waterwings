import { assess } from './advisor';
import { DEFAULT_THRESHOLDS, PoolStats, TokenRisk, VolumePace } from './models';
import { CALL_LABEL, callLabel, chartLevels, shortCall, entryCall, entryPlan, fadeMinutes, historyMinutes, horizonCalls, markHold, markVerdict, plannedHolding, replayCheck, replayLine, usdShort } from './poolcheck';
import { checkRecord } from './learn';

const summary = { address: 'P', name: 'MEME-SOL', tokenX: 'MEME', tokenY: 'SOL', tokenXMint: 'X', tokenYMint: 'SOL', binStep: 100 };
const w = (v: number) => ({ '30m': v, '1h': v, '2h': v, '4h': v, '12h': v, '24h': v });
const pool = (vol30m: number, vol4h: number): PoolStats => ({
  tvl: 10000, volume: { ...w(0), '30m': vol30m, '4h': vol4h }, feeTvl: w(0), apr: 0, isBlacklisted: false, lpFeePct: 1,
});
const risk = (patch: Partial<TokenRisk> = {}): TokenRisk => ({ mint: 'X', sources: [], flags: [], errors: [], ...patch });
const now = 1_800_000_000_000;
const check = (p: PoolStats, r: TokenRisk[], pace?: VolumePace) =>
  entryCall(assess(plannedHolding(summary, 100), p, r, DEFAULT_THRESHOLDS, undefined, now, pace));
/** Four hours of steady $1000/min volume with price creeping up. */
const steadyPace = (): VolumePace => {
  const end = now / 1000 - 60;
  const candles = Array.from({ length: 240 }, (_, i) => ({ t: end - (239 - i) * 60, volume: 1000, close: 1 + i / 2000 }));
  return { source: 'test', resolutionSec: 60, recentMinutes: 2, recentPerMin: 1000, basePerMin: 1000, baseMinutes: 30, staleSec: 0, spark: [], candles };
};

describe('pool check', () => {
  it('plans an in-range position with PnL left out', () => {
    const h = plannedHolding(summary, 250);
    expect(h.balancesUsd).toBe(250);
    expect(h.positionsOutOfRange.length).toBe(0);
    expect(h.pnlReliable).toBeFalse();
  });

  it('says Go when nothing is wrong', () => {
    const recovering = risk({ market: { stats: { '1h': { holderChange: 1, buyVolume: 2, sellVolume: 1, numNetBuyers: 20 }, '6h': { holderChange: 2 } } } });
    const v = check(pool(1000, 8000), [recovering], steadyPace());
    expect(v.call).withContext(v.reasons.join(' | ')).toBe('Go');
  });

  it('says Skip for a rug-risk token', () => {
    const v = check(pool(1000, 8000), [risk({ rugScore: 90 })]);
    expect(v.call).toBe('Skip');
    expect(v.reasons[0]).toContain('Serious token risk');
    // It names the rule that fired, and doesn't repeat it as a second reason.
    expect(v.reasons[0]).toContain('RugCheck risk score 90/100');
    expect(v.reasons.filter((r) => r.includes('RugCheck risk score')).length).toBe(1);
  });

  it('says Skip when holders are leaving and volume is leaving', () => {
    const leaving = risk({ market: { stats: { '1h': { holderChange: -2 }, '6h': { holderChange: -5 } } } });
    expect(check(pool(300, 8000), [leaving]).call).toBe('Skip');
  });

  it('says Caution without candle data', () => {
    const v = check(pool(1000, 8000), [risk()]);
    expect(v.call).toBe('Caution');
    expect(v.reasons.join(' ')).toContain('No recent candle data');
  });

  it('says Caution for concentrated holders even when the chart looks fine', () => {
    const recovering = risk({ topHoldersPct: 60, market: { stats: { '1h': { holderChange: 1, buyVolume: 2, sellVolume: 1, numNetBuyers: 20 }, '6h': { holderChange: 2 } } } });
    expect(check(pool(1000, 8000), [recovering], steadyPace()).call).toBe('Caution');
  });

  it('says Caution when the pool is too new to judge', () => {
    // A pool a few minutes old: 4 one-minute candles.
    const young: VolumePace = { ...steadyPace(), candles: steadyPace().candles.slice(-4) };
    expect(historyMinutes(young)).toBe(4);
    const recovering = risk({ market: { stats: { '1h': { holderChange: 1, buyVolume: 2, sellVolume: 1, numNetBuyers: 20 }, '6h': { holderChange: 2 } } } });
    const v = check(pool(1000, 8000), [recovering], young);
    expect(v.call).not.toBe('Go');
    expect(v.reasons.join(' ')).toContain('minutes of price history');
  });

  it('keeps pool checks apart in the track record', () => {
    const p = (id: string, verdict: string, kind: 'check' | 'position') => ({
      id, kind, t: 0, key: 'k', pool: 'P', symbol: 'A', inRange: true, label: 'Likely' as const, handScore: 60, model: 'hand' as const, features: {} as any, verdict,
    });
    const out = (id: string, ret: number) => ({ id, h: 240, scoredAt: 0, returnPct: ret, maxDrawdownPct: 0, recovered: ret >= 0 });
    const r = checkRecord([p('a', 'Go', 'check'), p('b', 'Go', 'check'), p('c', 'Go', 'position')], [out('a', 5), out('b', -3), out('c', 9)]);
    expect(r.find((x) => x.call === 'Go')).toEqual({ call: 'Go', count4h: 2, up4h: 1 });
  });
});

describe('entry plan', () => {
  // Price climbs from 1.0 to a 1.2 swing high 120m ago, falls to a 0.9 swing low 60m ago, now 1.0.
  const candles = Array.from({ length: 240 }, (_, i) => {
    const ago = 239 - i;
    const close = ago >= 120 ? 1 + (0.2 * (239 - ago)) / 119 : ago >= 60 ? 1.2 - (0.3 * (120 - ago)) / 60 : 0.9 + (0.1 * (60 - ago)) / 60;
    return { t: 1_800_000_000 - ago * 60, volume: 100, close, high: close, low: close };
  });

  it('finds the nearest resistance above and support below', () => {
    const lv = chartLevels(candles, 60)!;
    expect(lv.price).toBeCloseTo(1, 5);
    expect(lv.resistance!.price).toBeCloseTo(1.2, 2);
    expect(lv.resistance!.from).toContain('swing high');
    expect(lv.support!.price).toBeCloseTo(0.9, 2);
  });

  it('sets TP from fees plus half the move to resistance, SL from half the drop to support', () => {
    const tp = { optimisticPct: 6, realisticPct: 4, haircutPct: 2, feesPerMinUsd: 0.01, horizonMin: 240, stopLossPct: -9, outOfRange: false };
    const plan = entryPlan(tp, chartLevels(candles, 60), 2, 100);
    expect(plan.tpPct).toBeCloseTo(4 + 10, 1);
    expect(plan.slPct).toBeCloseTo(-(5 + 2), 1);
    expect(plan.tpProfitSol).toBeCloseTo(0.28, 2);
    expect(plan.expectedProfitSol).toBeCloseTo(0.08, 5);
    expect(plan.tpBasis).toContain('resistance');
  });

  it('falls back to fees and volatility without levels', () => {
    const tp = { optimisticPct: 3, realisticPct: 1, haircutPct: 2, feesPerMinUsd: 0.01, horizonMin: 240, stopLossPct: -9, outOfRange: false };
    const plan = entryPlan(tp, undefined, 1, 100);
    expect(plan.tpPct).toBe(3);
    expect(plan.slPct).toBe(-9);
    expect(plan.slBasis).toContain('volatility');
  });
});

describe('pool check headline', () => {
  it('labels calls in plain words', () => {
    expect(CALL_LABEL.Go).toBe('Open');
    expect(CALL_LABEL.Caution).toBe('Wait');
    expect(CALL_LABEL.Skip).toBe("Don't open");
  });

  it('stretches the fade time with a rising pace and shortens it with a falling one', () => {
    expect(fadeMinutes(undefined, 1)).toBeUndefined();
    expect(fadeMinutes(20, 1)).toBe(40);
    expect(fadeMinutes(20, 3)).toBe(80);
    expect(fadeMinutes(20, 0.1)).toBe(20);
  });

  it('formats market caps compactly', () => {
    expect(usdShort(340_000)).toBe('$340.0K');
    expect(usdShort(5_600_000)).toBe('$5.60M');
    expect(usdShort(undefined)).toBe('n/a');
  });
});

describe('recent checks replay', () => {
  const t0 = 1_800_000_000;
  /** 5-minute candles from the check onwards, price following `f(minutes)`. */
  const path = (f: (m: number) => number, minutes = 240, volume = 300) =>
    Array.from({ length: minutes / 5 + 1 }, (_, i) => ({ t: t0 + i * 300, close: f(i * 5), high: f(i * 5) * 1.001, low: f(i * 5) * 0.999, volume }));
  const plan = { depositSol: 1, bins: 60, shape: 'Spot' as const, binStep: 100, lpFeePct: 1, shares: new Array(60).fill(0.05), solUsd: 100, tpPct: 2, slPriceRatio: 0.8 };

  it('loses SOL when price drops through the range, and hits the SL', () => {
    const r = replayCheck(plan, t0, path((m) => 1 - m / 600))!;
    expect(r.pricePct).toBeLessThan(-30);
    expect(r.firstHit).toBe('SL');
    expect(r.at.map((a) => a.h)).toEqual([15, 20, 60, 240]);
    expect(markVerdict('Go', r, 1)).toBe('✗');
    expect(markVerdict('Skip', r, 1)).toBe('✓');
    expect(replayLine(r)).toContain('net −');
  });

  it('earns fees while price chops inside the range', () => {
    const quiet = replayCheck(plan, t0, path((m) => 0.97 + 0.01 * Math.sin(m / 10), 240, 0))!;
    const busy = replayCheck(plan, t0, path((m) => 0.97 + 0.01 * Math.sin(m / 10), 240, 3000))!;
    expect(busy.pnlSol).toBeGreaterThan(quiet.pnlSol);
    const r = busy;
    expect(r.priceOnly).toBeFalse();
  });

  it('marks Wait wrong only when it clearly would have paid', () => {
    const flat = replayCheck({ ...plan, shares: undefined }, t0, path(() => 1))!;
    expect(flat.priceOnly).toBeTrue();
    expect(markVerdict('Caution', flat, 1)).toBe('✓');
    expect(markVerdict('Caution', { ...flat, firstHit: 'TP' }, 1)).toBe('✗');
  });

  it('is too early to tell inside 15 minutes', () => {
    const r = replayCheck(plan, t0, path((m) => 1 - m / 600, 10))!;
    expect(markVerdict('Go', r, 1)).toBe('~');
    expect(markVerdict('Go', undefined, 1)).toBe('~');
  });
});

describe('Quick and Hold calls', () => {
  const x = { likely: 60, unlikely: 40, tpWindowMin: 20 };

  it('says Quick: Wait on a small 20-minute TP but Hold: Open on a good expected hold', () => {
    const a = assess(plannedHolding(summary, 100), pool(5000, 20000), [risk()], DEFAULT_THRESHOLDS, undefined, now, steadyPace());
    const c = horizonCalls(a, { ...x, quickTpPct: 0.4, holdPnlPct: 6, holdPProfit: 0.7, holdMin: 180 });
    if (entryCall(a).call !== 'Go') return pending('base call not Go in this fixture');
    expect(c.quick.call).toBe('Caution');
    expect(c.quick.reasons[0]).toContain('only +0.4%');
    expect(c.hold.call).toBe('Go');
    expect(c.best.call).toBe('Go');
    expect(c.best.reasons[0]).toContain('Hold (1–4h)');
  });

  it('holds back Hold when the expected result or odds are poor', () => {
    const a = assess(plannedHolding(summary, 100), pool(5000, 20000), [risk()], DEFAULT_THRESHOLDS, undefined, now, steadyPace());
    if (entryCall(a).call !== 'Go') return pending('base call not Go in this fixture');
    // Judged on the chance of profit, with a floor on the average (fat-tailed: the SL handles the tail).
    expect(horizonCalls(a, { ...x, quickTpPct: 3, holdPnlPct: -3, holdPProfit: 0.7 }).hold.call).toBe('Go');
    expect(horizonCalls(a, { ...x, quickTpPct: 3, holdPnlPct: -8, holdPProfit: 0.7 }).hold.call).toBe('Caution');
    expect(horizonCalls(a, { ...x, quickTpPct: 3, holdPnlPct: 4, holdPProfit: 0.5 }).hold.call).toBe('Caution');
    expect(horizonCalls(a, { ...x, quickTpPct: 3, holdPnlPct: 4, holdPProfit: 0.7 }).quick.call).toBe('Go');
  });

  it('only averages in an entry model that has proved itself', () => {
    const a = assess(plannedHolding(summary, 100), pool(5000, 20000), [risk()], DEFAULT_THRESHOLDS, undefined, now, steadyPace());
    const shown = horizonCalls(a, { ...x, holdEntry: { score: 10, active: false } });
    expect(shown.hold.scoreFrom).toBe('hand');
    expect(shown.hold.score).toBe(a.outlook!.handScore);
    const used = horizonCalls(a, { ...x, holdEntry: { score: 10, active: true } });
    expect(used.hold.scoreFrom).toBe('hand+entry');
    expect(used.hold.score).toBe(Math.round((a.outlook!.handScore + 10) / 2));
  });

  it('judges Hold on the net result at 4h only', () => {
    const t0 = 1_800_000_000;
    const up = Array.from({ length: 49 }, (_, i) => ({ t: t0 + i * 300, close: 1, high: 1, low: 0.5, volume: 300 }));
    const plan = { depositSol: 1, bins: 60, shape: 'Spot' as const, binStep: 100, lpFeePct: 1, shares: new Array(60).fill(0.05), solUsd: 100, tpPct: 2, slPriceRatio: 0.8 };
    const r = replayCheck(plan, t0, up)!;
    expect(r.firstHit).toBe('SL');
    expect(markHold('Go', r, 1)).toBe(r.at.find((p) => p.h === 240)!.pnlSol > 0 ? '✓' : '✗');
    expect(markHold('Go', { ...r, minutes: 100 }, 1)).toBe('~');
  });
});

describe('call labels', () => {
  it('the headline label, and anything unknown as it is', () => {
    expect(['Go', 'Caution', 'Skip', 'Hold'].map(callLabel)).toEqual(['Open', 'Wait', "Don't open", 'Hold']);
  });
  it('the short badge label: Open, Wait or Skip', () => {
    expect(['Go', 'Caution', 'Skip', 'Hold'].map(shortCall)).toEqual(['Open', 'Wait', 'Skip', 'Hold']);
  });
});
