import { normCdf, stayProb, suggestRange } from './range-suggest';
import { gapVolatilityPerMin, volatilityPerMin } from './tp';

describe('range suggestion', () => {
  it('has a sound normal CDF', () => {
    expect(normCdf(0)).toBeCloseTo(0.5, 6);
    expect(normCdf(1.959964)).toBeCloseTo(0.975, 5);
    expect(normCdf(-1.281552)).toBeCloseTo(0.1, 5);
  });

  it('sizes the range so price stays inside for the hold about 80% of the time', () => {
    // 1% per minute noise, 4h hold, 100 bps bins.
    const r = suggestRange(0.01, 100, 240)!;
    expect(r.pStay).toBeGreaterThanOrEqual(0.8);
    // One bin fewer would fall short.
    expect(stayProb((1 - Math.pow(1.01, -(r.bins - 1))) * 100, 0.01, 240)).toBeLessThan(0.8);
    // A shorter hold needs a narrower range; calmer prices too.
    expect(suggestRange(0.01, 100, 20)!.bins).toBeLessThan(r.bins);
    expect(suggestRange(0.005, 100, 240)!.bins).toBeLessThan(r.bins);
  });

  it('says how often a given range keeps price inside', () => {
    expect(stayProb(50, 0.001, 240)).toBeCloseTo(1, 6);
    expect(stayProb(1, 0.05, 240)).toBeLessThan(0.05);
  });
});

describe('gap-scaled noise', () => {
  it('counts a move over a gap as that many minutes, not one', () => {
    // A trade every 5 minutes, each moving ±5%: about 2.2% per minute, not 5%.
    const sparse = Array.from({ length: 30 }, (_, i) => ({ t: i * 300, volume: 1, close: i % 2 ? 1.05 : 1 }));
    const naive = volatilityPerMin(sparse, 60)!;
    const gap = gapVolatilityPerMin(sparse, 60)!;
    expect(gap).toBeCloseTo(naive / Math.sqrt(5), 2);
  });

  it('matches the plain measure when no minutes are missing', () => {
    const full = Array.from({ length: 30 }, (_, i) => ({ t: i * 60, volume: 1, close: 1 + 0.01 * Math.sin(i) }));
    expect(gapVolatilityPerMin(full, 60)!).toBeCloseTo(volatilityPerMin(full, 60)!, 6);
  });
});
