import { atr, ema, supertrend, trendState, trueRange } from './indicators';
import { BANDS, bandFor, fillGaps, readyBars, rollUp } from './horizon';
import { MIN_WINDOWS, volumeDrift } from './drift';

const candle = (t: number, close: number, spread = 0.5) => ({ t, high: close + spread, low: close - spread, close });

describe('indicators', () => {
  it('EMA starts at the simple mean, then weights 2/(n+1)', () => {
    const e = ema([1, 2, 3, 4, 5, 6], 3);
    expect(e.slice(0, 2)).toEqual([undefined, undefined]);
    expect(e[2]).toBe(2);
    // 4 × 0.5 + 2 × 0.5 = 3, then 4, then 5 (k = 2/4).
    expect(e.slice(3)).toEqual([3, 4, 5]);
  });

  it("ATR uses Wilder's smoothing over the true range (gaps included)", () => {
    const c = [
      { t: 0, high: 10, low: 8, close: 9 },
      { t: 1, high: 12, low: 9, close: 11 },
      { t: 2, high: 11, low: 10, close: 10.5 },
      { t: 3, high: 15, low: 13, close: 14 }, // gap up: TR = 15 - 10.5
    ];
    expect(trueRange(c)).toEqual([2, 3, 1, 4.5]);
    const a = atr(c, 3);
    expect(a[2]).toBe(2);
    expect(a[3]).toBeCloseTo((2 * 2 + 4.5) / 3, 10);
  });

  it('Supertrend stays up in a rise, flips down when price breaks down, and says when', () => {
    const c = [...Array.from({ length: 30 }, (_, i) => candle(i * 60, 100 + i)), ...Array.from({ length: 15 }, (_, i) => candle((30 + i) * 60, 129 - 4 * (i + 1)))];
    const { dir } = supertrend(c, 10, 3);
    expect(dir[29]).toBe('up');
    expect(dir[44]).toBe('down');
    const s = trendState(c)!;
    expect(s.dir).toBe('down');
    expect(s.flippedAt).toBeGreaterThan(30 * 60);
    expect(s.aboveEma).toBeFalse();
  });
});

describe('time horizon', () => {
  it('picks coarser candles the longer a position is held', () => {
    expect(bandFor(30).label).toBe('1m');
    expect(bandFor(3 * 60).label).toBe('5m');
    expect(bandFor(20 * 60).label).toBe('15m');
    expect(bandFor(3 * 24 * 60).label).toBe('1h');
    // Out of range for an hour or more: one band up; waiting for recovery: the longest.
    expect(bandFor(3 * 60, 90).label).toBe('15m');
    expect(bandFor(10, 0, true).label).toBe('1h');
  });

  it('never reads coarser candles as finer ones, or a quiet tail past the newest candle as zero', () => {
    // Meteora 5m candles standing in for 1m (DICTATOR-SOL, 27 Oct): not read at all.
    const m5 = Array.from({ length: 12 }, (_, i) => ({ t: 6000 + i * 300, volume: 100, close: 1 }));
    expect(readyBars(m5, 300, BANDS[0], 6000 + 12 * 300 + 120)).toEqual({ bars: [], coarser: true });
    // 1m candles ending at 15:14 read at 15:16: the grid stops at the newest candle, no zero minutes after it.
    const m1 = Array.from({ length: 40 }, (_, i) => ({ t: 60_000 + i * 60, volume: 20, close: 1 }));
    const r = readyBars(m1, 60, BANDS[0], 60_000 + 42 * 60);
    expect(r.bars.length).toBe(40);
    expect(r.bars.at(-1)!.volume).toBe(20);
    // Newest candle over 10 minutes old: stale, no volume call.
    expect(readyBars(m1, 60, BANDS[0], 60_000 + 55 * 60).staleMin).toBeCloseTo(15, 5);
  });

  it('fills minutes with no trades as zero volume', () => {
    const b = fillGaps([{ t: 60, volume: 5, close: 1 }, { t: 240, volume: 2, close: 2 }], 60, 360);
    expect(b.map((x) => x.volume)).toEqual([5, 0, 0, 2, 0]);
    expect(b[1].close).toBe(1);
  });

  it('rolls 1m candles up into 5m bars', () => {
    const m1 = Array.from({ length: 10 }, (_, i) => ({ t: 600 + i * 60, volume: 1, close: i, high: i + 1, low: i - 1 }));
    const b = rollUp(m1, 60, 300);
    expect(b.map((x) => x.volume)).toEqual([5, 5]);
    expect(b[0]).toEqual(jasmine.objectContaining({ t: 600, open: 0, close: 4, high: 5, low: -1 }));
  });
});

describe('per-pool volume drift', () => {
  it('calls a quiet spell normal for a pool that is always this quiet', () => {
    // Volume swings 50-150 per bar all the time (2-bar windows 150-230): 170 is within its usual drift.
    const cycle = [50, 150, 80, 120, 100];
    const bars = Array.from({ length: 100 }, (_, i) => ({ t: i, volume: cycle[i % 5] }));
    bars.push({ t: 100, volume: 80 }, { t: 101, volume: 90 });
    const d = volumeDrift(bars, 2, 96)!;
    expect(d.z).toBeGreaterThan(-2);
  });

  it('flags a drop well outside the pool’s usual drift', () => {
    const bars = Array.from({ length: 100 }, (_, i) => ({ t: i, volume: 100 + (i % 5) * 5 }));
    bars.push({ t: 100, volume: 10 }, { t: 101, volume: 10 });
    const d = volumeDrift(bars, 2, 96)!;
    expect(d.z).toBeLessThan(-3);
    expect(d.ratio).toBeLessThan(0.2);
    expect(d.pctile).toBe(0);
  });

  it('needs enough history', () => {
    const bars = Array.from({ length: MIN_WINDOWS }, (_, i) => ({ t: i, volume: 1 }));
    expect(volumeDrift(bars, 2, 96)).toBeUndefined();
  });
});
