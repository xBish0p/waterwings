import { legOf, level, nearestLevels, readFib } from './fib';
import { featurize } from './learn';

/** Hourly candles: up to 2.0, down to 1.0, then back to `last`. */
const hourly = (last: number) =>
  [1.2, 1.6, 2.0, 1.7, 1.3, 1.0, 1.1, last].map((p, i) => ({ t: i * 3600, high: p * 1.01, low: p * 0.99, close: p }));

describe('ATH and Fibonacci', () => {
  it('finds the leg from the high to the low after it', () => {
    const leg = legOf(hourly(1.3))!;
    expect(leg.high).toBeCloseTo(2.02, 6);
    expect(leg.low).toBeCloseTo(0.99, 6);
    expect(leg.highAgoSec).toBe(5 * 3600);
  });

  it('places price within the retracement', () => {
    const leg = legOf(hourly(1.5))!;
    const f = readFib(leg, 1.5, hourly(1.5).slice(-3));
    expect(f.retrace).toBeCloseTo((1.5 - 0.99) / (2.02 - 0.99), 6);
    expect(f.text).toContain('between 0.382 and 0.5');
  });

  it('spots a hold and a rejection at a level', () => {
    const leg = { high: 2, low: 1, highAgoSec: 3600 };
    const at618 = level(leg, 0.618);
    const held = readFib(leg, at618 * 1.05, [{ t: 0, high: at618 * 1.06, low: at618 * 1.005, close: at618 * 1.05 }]);
    expect(held.held).toBe(0.618);
    const rejected = readFib(leg, at618 * 0.95, [{ t: 0, high: at618 * 0.995, low: at618 * 0.94, close: at618 * 0.95 }]);
    expect(rejected.rejected).toBe(0.618);
  });

  it('gives the nearest level above and below as references', () => {
    const leg = { high: 2, low: 1, highAgoSec: 3600 };
    const r = nearestLevels([{ leg, name: 'ATH' }], 1.45);
    expect(r.above!.label).toBe('0.5 retrace of the ATH leg');
    expect(r.above!.ratio).toBeCloseTo(1.5 / 1.45, 6);
    expect(r.below!.label).toBe('0.382 retrace of the ATH leg');
  });

  it('feeds small-range features into learning', () => {
    const x = featurize({ seriousRisk: false, inRange: true, athDistance: 0.25, fibRetrace: 0.6, fibHold: 1 });
    expect(x.athDistance).toBeCloseTo(-0.5, 6);
    expect(x.fibRetrace).toBeCloseTo(0.2, 6);
    expect(x.fibHold).toBe(1);
  });
});
