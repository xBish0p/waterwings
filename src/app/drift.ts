import { Bar } from './horizon';

/**
 * A pool's own normal volume drift: how far its volume over a window usually sits from its
 * median, learned from its own history at the band's timeframe. Robust (median and MAD on log
 * volume, so a few spikes don't move it, and quiet and busy pools compare alike).
 */

/** Fewest past windows needed to call something unusual for this pool. */
export const MIN_WINDOWS = 24;

export interface Drift {
  /** Recent window volume over the median window of the baseline (1 = typical). */
  ratio: number;
  /** How many of the pool's usual swings (MAD of log volume) the recent window is from the median; negative = quieter. */
  z: number;
  /** Share of past windows that were at least as quiet (0-1): the recent window's percentile. */
  pctile: number;
  /** Past windows the baseline is made of. */
  n: number;
  recentVolume: number;
  medianVolume: number;
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/**
 * The last `recentBars` bars against every earlier window of the same length (sliding by one bar)
 * inside the last `baselineBars` before them. Undefined with too little history.
 */
export function volumeDrift(bars: Bar[], recentBars: number, baselineBars: number): Drift | undefined {
  if (bars.length < recentBars + MIN_WINDOWS) return undefined;
  const v = bars.map((b) => b.volume);
  const sumAt = (end: number) => {
    let s = 0;
    for (let i = end - recentBars; i < end; i++) s += v[i];
    return s;
  };
  const recent = sumAt(v.length);
  const start = Math.max(recentBars, v.length - recentBars - baselineBars + recentBars);
  const past: number[] = [];
  for (let end = start; end <= v.length - recentBars; end++) past.push(sumAt(end));
  if (past.length < MIN_WINDOWS) return undefined;
  const lg = (x: number) => Math.log1p(x);
  const logs = past.map(lg);
  const med = median(logs);
  // MAD scaled to a standard deviation; floored so a dead-flat history doesn't turn tiny moves into huge z.
  const mad = Math.max(1.4826 * median(logs.map((x) => Math.abs(x - med))), 0.05);
  return {
    ratio: Math.expm1(med) > 0 ? recent / Math.expm1(med) : recent > 0 ? Infinity : 1,
    z: (lg(recent) - med) / mad,
    pctile: past.filter((x) => x <= recent).length / past.length,
    n: past.length,
    recentVolume: recent,
    medianVolume: Math.expm1(med),
  };
}
