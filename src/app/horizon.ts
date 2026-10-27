/**
 * Sliding time horizon: the longer a position has been held, the coarser the candles its volume
 * and trend are judged on, and the longer the baseline. Crash events (fast drop, sell-offs) stay on
 * 1m at every age; this only covers volume and trend.
 */

export interface Band {
  /** 1 = under 2h, 2 = 2-12h, 3 = 12-48h, 4 = over 48h. */
  band: 1 | 2 | 3 | 4;
  /** Candle size, seconds. */
  resolutionSec: number;
  /** Recent window judged, minutes. */
  recentMin: number;
  /** Baseline the recent window is compared with, minutes. */
  baselineMin: number;
  /** "5m", "15m", "1h". */
  label: string;
}

export const BANDS: Band[] = [
  { band: 1, resolutionSec: 60, recentMin: 5, baselineMin: 30, label: '1m' },
  { band: 2, resolutionSec: 300, recentMin: 30, baselineMin: 6 * 60, label: '5m' },
  { band: 3, resolutionSec: 900, recentMin: 60, baselineMin: 24 * 60, label: '15m' },
  { band: 4, resolutionSec: 3600, recentMin: 180, baselineMin: 5 * 24 * 60, label: '1h' },
];

/**
 * The band for a position held `heldMin` minutes. Out of range for over an hour moves it one band
 * up (it's already waiting); "waiting for recovery" forces the longest band.
 */
export function bandFor(heldMin: number, outOfRangeMin = 0, waiting = false): Band {
  if (waiting) return BANDS[3];
  let i = heldMin < 120 ? 0 : heldMin < 720 ? 1 : heldMin < 2880 ? 2 : 3;
  if (outOfRangeMin >= 60) i = Math.min(3, i + 1);
  return BANDS[i];
}

export interface Bar {
  t: number;
  volume: number;
  open?: number;
  high?: number;
  low?: number;
  close?: number;
}

/**
 * Candles rolled up into `resSec` buckets (aligned to the clock). Missing source candles are no
 * trades: the bucket's volume is what traded, its price the last close seen.
 */
export function rollUp<T extends Bar>(candles: T[], fromSec: number, resSec: number): Bar[] {
  if (resSec <= fromSec) return candles.map((c) => ({ ...c }));
  const out = new Map<number, Bar>();
  for (const c of [...candles].sort((a, b) => a.t - b.t)) {
    const k = Math.floor(c.t / resSec) * resSec;
    const b = out.get(k);
    if (!b) out.set(k, { t: k, volume: c.volume, open: c.open ?? c.close, high: c.high ?? c.close, low: c.low ?? c.close, close: c.close });
    else {
      b.volume += c.volume;
      if (c.high !== undefined) b.high = Math.max(b.high ?? c.high, c.high);
      if (c.low !== undefined) b.low = Math.min(b.low ?? c.low, c.low);
      if (c.close !== undefined) b.close = c.close;
    }
  }
  return [...out.values()].sort((a, b) => a.t - b.t);
}

/**
 * Bars on a complete clock grid up to `endT` (exclusive): sources leave out intervals with no
 * trades, which are zero volume, not missing time. Prices carry the last close.
 */
export function fillGaps(bars: Bar[], resSec: number, endT: number): Bar[] {
  if (!bars.length) return [];
  const by = new Map(bars.map((b) => [Math.floor(b.t / resSec) * resSec, b]));
  const out: Bar[] = [];
  let last = bars[0].close;
  for (let t = Math.floor(bars[0].t / resSec) * resSec; t + resSec <= endT; t += resSec) {
    const b = by.get(t);
    if (b) {
      out.push(b);
      last = b.close ?? last;
    } else out.push({ t, volume: 0, open: last, high: last, low: last, close: last });
  }
  return out;
}

/**
 * Bars ready to judge at a band: on the band's grid, with intervals between candles counted as
 * no trades. Not read when the source is coarser than the band (e.g. Meteora 5m candles standing
 * in for 1m), and nothing after the newest candle is assumed: a source can lag, so a quiet tail is
 * unknown, not zero. Too old a newest candle means the data is stale (no volume call).
 */
export function readyBars(raw: Bar[], sourceResSec: number, band: Band, nowSec: number): { bars: Bar[]; staleMin?: number; coarser?: boolean } {
  if (sourceResSec > band.resolutionSec) return { bars: [], coarser: true };
  if (!raw.length) return { bars: [] };
  const end = Math.floor(raw[raw.length - 1].t / band.resolutionSec) * band.resolutionSec + band.resolutionSec;
  const staleSec = nowSec - end;
  if (staleSec > Math.max(band.recentMin * 60, 600)) return { bars: [], staleMin: staleSec / 60 };
  return { bars: fillGaps(raw, band.resolutionSec, end) };
}

