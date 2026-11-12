import { chainSide, rangeBar, shownRange } from './range-bar';
import { suggestedSl, winBackHours } from './sided';
import { calmVolatilityPerMin, volatilityPerMin } from './tp';

describe('range bar', () => {
  it('says the chain read is out above or below only past one bin', () => {
    expect(chainSide({ lowPct: -44, highPct: -14 }, 100)).toBe('above');
    expect(chainSide({ lowPct: 6, highPct: 40 }, 100)).toBe('below');
    expect(chainSide({ lowPct: -20, highPct: -0.5 }, 100)).toBeUndefined();
    expect(chainSide({ lowPct: -20, highPct: 9 }, 100)).toBeUndefined();
    expect(chainSide(undefined, 100)).toBeUndefined();
  });

  it('agrees with "in range" when the bin read is off by one bin at an edge, and only then', () => {
    // binStep 100 = 1% a bin. Price a hair above the top edge while Meteora says in range: on the edge.
    expect(shownRange({ lowPct: -20, highPct: -0.4 }, 100, true)).toEqual({ lowPct: -20, highPct: 0 });
    expect(shownRange({ lowPct: 0.6, highPct: 20 }, 100, true)).toEqual({ lowPct: 0, highPct: 20 });
    expect(rangeBar(shownRange({ lowPct: -20, highPct: -0.4 }, 100, true)).labels.some((l) => l.kind === 'reenter')).toBeFalse();
    // More than a bin out, or Meteora also says out: left as read.
    expect(shownRange({ lowPct: -20, highPct: -1.5 }, 100, true)).toEqual({ lowPct: -20, highPct: -1.5 });
    expect(shownRange({ lowPct: -20, highPct: -0.4 }, 100, false)).toEqual({ lowPct: -20, highPct: -0.4 });
  });

  it('puts each label under its own mark', () => {
    const b = rangeBar({ lowPct: -14, highPct: 47 }, -18);
    const low = b.labels.find((l) => l.kind === 'low')!;
    const high = b.labels.find((l) => l.kind === 'high')!;
    expect(low.at).toBeCloseTo(b.lo, 9);
    expect(high.at).toBeCloseTo(b.hi, 9);
    expect(b.sl).toBeLessThan(b.lo);
    expect(b.slOff).toBeFalse();
  });

  it('keeps a far SL off the scale so the range isn\'t squeezed (NIO: -14% to +47%, SL -60%)', () => {
    const b = rangeBar({ lowPct: -14, highPct: 47 }, -60);
    expect(b.slOff).toBeTrue();
    expect(b.sl).toBeUndefined();
    expect(b.slLabeled).toBeFalse();
    expect(b.hi - b.lo).toBeGreaterThan(70);
  });

  it('names a nearby SL on its own line rather than over the bottom label', () => {
    const b = rangeBar({ lowPct: -20, highPct: 20 }, -22);
    expect(b.sl).toBeDefined();
    expect(b.labels.some((l) => l.kind === 'sl')).toBeFalse();
    expect(b.slLabeled).toBeFalse();
  });

  it('labels the re-entry edge when out of range, with the SL on its own line', () => {
    const b = rangeBar({ lowPct: 10, highPct: 40 }, -6);
    expect(b.labels.map((l) => l.text)).toEqual(['+10% to re-enter']);
    expect(b.slLabeled).toBeFalse();
  });

  it('says which side and what the position holds once out of range', () => {
    const held = { above: 'SOL', below: 'AMD' };
    expect(rangeBar({ lowPct: -44, highPct: -14 }, undefined, held).labels.map((l) => l.text)).toEqual(['above range · all SOL · -14% to re-enter']);
    expect(rangeBar({ lowPct: 10, highPct: 40 }, undefined, held).labels.map((l) => l.text)).toEqual(['below range · all AMD · +10% to re-enter']);
  });
});

describe('SL rules', () => {
  it('says which rule set the SL and gives both values', () => {
    const s = suggestedSl(0.86, 0.059, 5);
    expect(s.rule).toBe('noise');
    expect(s.bufferRatio).toBeCloseTo(0.817, 3);
    expect(s.noiseRatio).toBeCloseTo(0.4, 2);
    expect(suggestedSl(0.86, 0.001, 5).rule).toBe('buffer');
  });

  it('works out the hours of fees to win back the loss at the SL', () => {
    expect(winBackHours(-20, 5)).toBe(4);
    expect(winBackHours(-20, 0)).toBeUndefined();
  });

  it('measures noise as the median hour of the last 6, so one spike hour does not set it', () => {
    const candles: { t: number; volume: number; close: number }[] = [];
    let p = 1;
    for (let i = 0; i < 360; i++) {
      // Calm: ±0.5% a minute; the last hour swings ±8% a minute.
      const step = i >= 300 ? 0.08 : 0.005;
      p *= i % 2 ? 1 + step : 1 / (1 + step);
      candles.push({ t: i * 60, volume: 1, close: p });
    }
    const lastHour = volatilityPerMin(candles.slice(300), 60)!;
    const calm = calmVolatilityPerMin(candles, 60, 6)!;
    expect(calm.hours).toBe(6);
    expect(calm.sigma).toBeLessThan(lastHour / 5);
    // Only an hour of history: the same as the last hour.
    expect(calmVolatilityPerMin(candles.slice(300), 60, 6)!.sigma).toBeCloseTo(lastHour, 9);
  });
});
