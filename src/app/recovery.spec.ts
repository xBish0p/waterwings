import { priceAction, recoveryOutlook, trendPctPerHour } from './recovery';
import { VolumePace } from './models';

const END = 1_800_000_000;
/** One candle a minute for `n` minutes, oldest first, with close from `price(minutesAgo)`. */
const series = (n: number, price: (ago: number) => number): VolumePace['candles'] =>
  Array.from({ length: n }, (_, i) => {
    const ago = n - 1 - i;
    return { t: END - ago * 60, volume: 100, close: price(ago) };
  });

const base = { seriousRisk: false, likelyScore: 60, unlikelyScore: 40 };

describe('recovery', () => {
  it('measures a steady trend per hour', () => {
    // +10% per hour, compounding.
    const c = series(120, (ago) => Math.pow(1.1, -ago / 60));
    expect(trendPctPerHour(c, 60)!).toBeCloseTo(10, 0);
  });

  it('spots a higher low after a dump', () => {
    // Falls for 2h to a low 70 minutes ago, then climbs.
    const c = series(240, (ago) => (ago > 70 ? 1 + (ago - 70) / 100 : 1 + (70 - ago) / 300));
    const pa = priceAction(c);
    expect(pa.higherLow).toBeTrue();
    expect(pa.drawdownPct!).toBeLessThan(-15);
    expect(pa.retraced!).toBeGreaterThan(0);
  });

  it('rates a steady bleed with holders leaving as Unlikely', () => {
    const c = series(240, (ago) => Math.pow(0.9, -ago / 60));
    const o = recoveryOutlook({
      ...base,
      candles: c,
      market: { stats: { '1h': { holderChange: -1, buyVolume: 500, sellVolume: 1000, numNetBuyers: -10 }, '6h': { holderChange: -3 } } },
    })!;
    expect(o.label).toBe('Unlikely');
    expect(o.downtrend).toBeTrue();
    expect(o.holdersShrinking).toBeTrue();
    expect(o.netSellers).toBeTrue();
  });

  it('rates a basing bounce with net buyers as Likely and recovering', () => {
    const c = series(240, (ago) => (ago > 70 ? 1 + (ago - 70) / 100 : 1 + (70 - ago) / 300));
    const o = recoveryOutlook({
      ...base,
      candles: c,
      market: { stats: { '1h': { holderChange: 0.5, buyVolume: 1500, sellVolume: 1000, numNetBuyers: 20 }, '6h': { holderChange: 1 } } },
    })!;
    expect(o.label).toBe('Likely');
    expect(o.recovering).toBeTrue();
  });

  it('pulls the score down for serious token risk', () => {
    const c = series(240, () => 1);
    expect(recoveryOutlook({ ...base, candles: c, seriousRisk: true })!.score).toBeLessThanOrEqual(40);
  });
});
