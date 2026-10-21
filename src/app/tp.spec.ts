import { fitDecay, projectTp, volatilityPerMin } from './tp';
import { VolumePace } from './models';

const END = 1_800_000_000;
/** 60 one-minute candles, oldest first, volume halving every `half` minutes (flat if undefined). */
function candles(startPerMin: number, half?: number, closes?: (i: number) => number): VolumePace['candles'] {
  return Array.from({ length: 60 }, (_, i) => {
    const age = 59 - i;
    return {
      t: END - age * 60,
      volume: half ? startPerMin * Math.pow(0.5, -age / half) : startPerMin,
      close: closes ? closes(i) : 1,
    };
  });
}
const pace = (c: VolumePace['candles']): VolumePace => ({
  source: 'test', resolutionSec: 60, recentMinutes: 2, recentPerMin: 0, basePerMin: 0, baseMinutes: 30, staleSec: 0, spark: [], candles: c,
});

describe('tp', () => {
  it('recovers a volume half-life', () => {
    const fit = fitDecay(candles(1000, 20), 60)!;
    expect(fit.halfLifeMin!).toBeGreaterThan(18);
    expect(fit.halfLifeMin!).toBeLessThan(22);
    expect(fit.nowPerMin / 1000).toBeGreaterThan(0.9);
    expect(fit.nowPerMin / 1000).toBeLessThan(1.1);
  });

  it('treats flat volume as having no half-life', () => {
    expect(fitDecay(candles(500), 60)!.halfLifeMin).toBeUndefined();
  });

  it('measures zero volatility for a constant price', () => {
    expect(volatilityPerMin(candles(500), 60)).toBe(0);
  });

  it('projects fees as the decay integral with no haircut at zero volatility', () => {
    // $1000/min now, 1% LP fee, 10% of TVL => $1/min; half-life 20m => 20/ln2 ≈ 28.9 fee-minutes.
    const tp = projectTp({ positionUsd: 100, poolTvlUsd: 1000, lpFeePct: 1, pace: pace(candles(1000, 20)), horizonMin: 240 })!;
    expect(tp.feesPerMinUsd).toBeCloseTo(1, 0);
    expect(tp.optimisticPct).toBeGreaterThan(26);
    expect(tp.optimisticPct).toBeLessThan(32);
    expect(tp.realisticPct).toBeCloseTo(tp.optimisticPct, 5);
  });

  it('keeps the level right when most minutes are empty', () => {
    // $600 traded once every 10 minutes: average $60/min, flat.
    const sparse = candles(0).map((c, i) => ({ ...c, volume: i % 10 === 0 ? 600 : 0 }));
    const fit = fitDecay(sparse, 60)!;
    expect(fit.nowPerMin).toBeGreaterThan(40);
    expect(fit.nowPerMin).toBeLessThan(90);
  });

  it('projects nothing while out of range', () => {
    const tp = projectTp({ positionUsd: 100, outOfRange: true, poolTvlUsd: 1000, lpFeePct: 1, pace: pace(candles(1000, 20)), horizonMin: 240 })!;
    expect(tp.optimisticPct).toBe(0);
    expect(tp.realisticPct).toBe(0);
  });

  it('caps flat volume at the horizon and haircuts for volatility', () => {
    const wobbly = candles(1000, undefined, (i) => (i % 2 ? 1.05 : 1));
    const tp = projectTp({ positionUsd: 100, poolTvlUsd: 1000, lpFeePct: 1, pace: pace(wobbly), horizonMin: 60 })!;
    expect(tp.optimisticPct).toBeCloseTo(60, 0);
    expect(tp.haircutPct).toBeGreaterThan(0);
    expect(tp.realisticPct).toBeLessThan(tp.optimisticPct);
    expect(tp.stopLossPct).toBeLessThan(0);
  });
});
