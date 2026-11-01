import { entryDrops, fastDrop, plannedWidth, tokenPriceCandles, widthOf } from './fastdrop';

/** One-minute candles from closes (high = max(open, close), low = min). */
const minutes = (closes: number[], t0 = 0) =>
  closes.map((c, i) => {
    const o = i ? closes[i - 1] : c;
    return { t: t0 + i * 60, close: c, high: Math.max(o, c), low: Math.min(o, c) };
  });

describe('fastDrop', () => {
  it('calls a fall of half the range within a minute or two a Close', () => {
    // 30% range, -15% in one minute.
    const d = fastDrop(minutes([100, 100, 100, 100, 85]), 0.3)!;
    expect(d.level).toBe('close');
    expect(d.dropPct).toBeCloseTo(15, 5);
    expect(d.ofRange).toBeCloseTo(0.5, 5);
  });

  it('calls a quarter of the range fast a Close soon', () => {
    expect(fastDrop(minutes([100, 100, 100, 100, 92]), 0.3)!.level).toBe('close-soon');
  });

  it('treats the same fall over 5-15 minutes as a Watch, cleared once half is won back', () => {
    const slow = minutes([100, 97, 94, 91, 88, 85, 85]);
    expect(fastDrop(slow, 0.3)!.level).toBe('watch');
    const back = minutes([100, 97, 94, 91, 88, 85, 93]);
    expect(fastDrop(back, 0.3)!.level).toBe('none');
  });

  it('says nothing without a range or enough candles', () => {
    expect(fastDrop(minutes([100, 85]), undefined)).toBeUndefined();
    expect(fastDrop(minutes([100]), 0.3)).toBeUndefined();
  });

  it('works on 15s candles too', () => {
    const cs = [100, 100, 100, 100, 100, 100, 95, 90, 84].map((c, i) => ({ t: i * 15, close: c }));
    expect(fastDrop(cs, 0.3)!.level).toBe('close');
  });
});

describe('entryDrops', () => {
  it('counts one-minute crashes of half the planned range in the last hour, once each', () => {
    const closes = Array(60).fill(100);
    closes[20] = 80; // -20% in a minute on a 30% range
    closes[21] = 80;
    closes[40] = 98;
    const r = entryDrops(minutes(closes), 0.3)!;
    expect(r.count).toBe(1);
    expect(r.worstPct).toBeCloseTo(20, 5);
    expect(entryDrops(minutes(Array(60).fill(100)), 0.3)!.count).toBe(0);
  });
});

describe('range widths', () => {
  it('reads widths from range edges and from a planned SOL-sided range', () => {
    expect(widthOf({ lowPct: -20, highPct: 10 })).toBeCloseTo(0.3, 5);
    expect(plannedWidth(60, 100)).toBeCloseTo(1 - Math.pow(1.01, -60), 6);
  });
});

describe('stale candles and the drop start', () => {
  it('no fast drop from candles older than 3 minutes; the drop reports where it started', () => {
    const cs = minutes([100, 100, 100, 100, 85]);
    const lastT = cs[cs.length - 1].t;
    expect(fastDrop(cs, 0.3, lastT + 600)).toBeUndefined();
    const d = fastDrop(cs, 0.3, lastT + 30)!;
    expect(d.fromPrice).toBe(100);
    expect(d.nowPrice).toBe(85);
  });
});

describe('SOL as token X', () => {
  it('flips the candles, so a token pump is not read as a drop', () => {
    // Tokens per SOL falling from 100 to 85 = the token rising about 18%.
    const cs = minutes([100, 100, 100, 100, 85]);
    expect(fastDrop(tokenPriceCandles(cs, true), 0.3)!.level).toBe('none');
    expect(fastDrop(tokenPriceCandles(cs, false), 0.3)!.level).toBe('close');
  });
});
