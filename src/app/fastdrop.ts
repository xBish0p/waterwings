/**
 * Speed of a price drop against the position's range. A drop that eats a big share of the range
 * within a minute or two is the dangerous kind; the same drop over 5-15 minutes that wins half of it
 * back is ordinary volatility. Shown and alerted only for now: not part of any verdict or call until
 * it's been backtested. Pure: candles in, a reading out.
 */

export interface DropCandle {
  t: number;
  close?: number;
  high?: number;
  low?: number;
}

export type DropLevel = 'none' | 'watch' | 'close-soon' | 'close';

export interface FastDrop {
  level: DropLevel;
  /** Fall from the recent high to now, % of price, and over how many minutes. */
  dropPct: number;
  minutes: number;
  /** The drop as a share of the range width (1 = the whole range). */
  ofRange: number;
  text: string;
  /** The price the drop fell from, and the latest close (to tell when it has been won back). */
  fromPrice?: number;
  nowPrice?: number;
}

/** For a pool with SOL as token X the candles are SOL per token turned around (tokens per SOL): flip them to the token's price. */
export function tokenPriceCandles<T extends DropCandle>(cs: T[], solIsX: boolean): T[] {
  if (!solIsX) return cs;
  const inv = (v: number | undefined) => (v && v > 0 ? 1 / v : v);
  return cs.map((c) => ({ ...c, close: inv(c.close), high: inv(c.low), low: inv(c.high) }));
}

/** Candles older than this at the latest close are too stale to call a fast drop on (seconds). */
export const DROP_STALE_SEC = 180;

/** Thresholds as shares of the range width (set up front, not tuned on the replay). */
export const FAST_CLOSE = 0.5;
export const FAST_CLOSE_SOON = 0.25;
export const SLOW_WATCH = 0.25;

const priced = (cs: DropCandle[]) => cs.filter((c) => (c.close ?? 0) > 0).sort((a, b) => a.t - b.t);
const pct = (x: number) => (x * 100 >= 10 ? (x * 100).toFixed(0) : (x * 100).toFixed(1));

/**
 * The fall over the last ~2 minutes (from the highest high to the latest close) and, failing that,
 * over the last 15 minutes unless half of it has been won back. `widthFrac` is the range width as a
 * fraction of the price (0.3 = a 30% range).
 */
export function fastDrop(candles: DropCandle[], widthFrac: number | undefined, nowSec?: number): FastDrop | undefined {
  const cs = priced(candles);
  if (cs.length < 2 || !widthFrac || widthFrac <= 0) return undefined;
  const last = cs[cs.length - 1];
  // Stale candles (e.g. cached while rate limited) can't say what price is doing now.
  if (nowSec !== undefined && nowSec - last.t > DROP_STALE_SEC) return undefined;
  const now = last.close!;
  const highOf = (c: DropCandle) => c.high ?? c.close!;
  const lowOf = (c: DropCandle) => c.low ?? c.close!;

  // Fast: the last two minutes (the previous candle's close counts as where it started).
  const fast = cs.filter((c) => c.t >= last.t - 120);
  const before = cs[cs.indexOf(fast[0]) - 1];
  const peakFast = Math.max(...fast.map(highOf), before?.close ?? 0);
  const dropFast = peakFast > 0 ? Math.max(0, (peakFast - now) / peakFast) : 0;
  const share = dropFast / widthFrac;
  const minutes = Math.max(1, Math.round((last.t - fast[0].t) / 60) + 1);
  if (share >= FAST_CLOSE_SOON) {
    const level: DropLevel = share >= FAST_CLOSE ? 'close' : 'close-soon';
    return { level, dropPct: dropFast * 100, minutes, ofRange: share, text: `Price fell ${pct(dropFast)}% in ${minutes} min, ${pct(share)}% of your range width`, fromPrice: peakFast, nowPrice: now };
  }

  // Slow: the last 15 minutes, from the high to the low after it, unless half has been won back.
  const slow = cs.filter((c) => c.t >= last.t - 900);
  let peakIdx = 0;
  slow.forEach((c, i) => (highOf(c) > highOf(slow[peakIdx]) ? (peakIdx = i) : 0));
  const peak = highOf(slow[peakIdx]);
  const after = slow.slice(peakIdx);
  const low = Math.min(...after.map(lowOf));
  const dropSlow = peak > 0 ? (peak - low) / peak : 0;
  const won = peak > low ? (now - low) / (peak - low) : 1;
  const slowShare = dropSlow / widthFrac;
  if (slowShare >= SLOW_WATCH && won < 0.5) {
    const m = Math.max(1, Math.round((last.t - slow[peakIdx].t) / 60));
    return { level: 'watch', dropPct: dropSlow * 100, minutes: m, ofRange: slowShare, text: `Price fell ${pct(dropSlow)}% over ${m} min (${pct(slowShare)}% of your range width), not won back yet`, fromPrice: peak, nowPrice: now };
  }
  return { level: 'none', dropPct: dropFast * 100, minutes, ofRange: share, text: '', nowPrice: now };
}

/**
 * Before entry: how often the pool fell by at least half the planned range width within a minute
 * over the last hour (each candle's low against the highest high of the minute before it).
 */
export function entryDrops(candles: DropCandle[], widthFrac: number | undefined, lookbackSec = 3600): { count: number; worstPct: number; text: string } | undefined {
  const cs = priced(candles);
  if (cs.length < 3 || !widthFrac || widthFrac <= 0) return undefined;
  const end = cs[cs.length - 1].t;
  let count = 0;
  let worst = 0;
  let lastHit = -Infinity;
  for (const c of cs) {
    if (c.t < end - lookbackSec) continue;
    const prior = cs.filter((p) => p.t < c.t && p.t >= c.t - 60);
    if (!prior.length) continue;
    const peak = Math.max(...prior.map((p) => p.high ?? p.close!));
    const drop = peak > 0 ? (peak - (c.low ?? c.close!)) / peak : 0;
    worst = Math.max(worst, drop);
    // One crash counts once, even if it spans a few candles.
    if (drop >= widthFrac * FAST_CLOSE && c.t - lastHit > 120) {
      count++;
      lastHit = c.t;
    }
  }
  const text = count
    ? `Fell ${count === 1 ? 'once' : `${count} times`} by half the planned range or more within a minute in the last hour (worst ${pct(worst)}%)`
    : '';
  return { count, worstPct: worst * 100, text };
}

/** Range width (fraction of price) from a position's range edges as % from the price. */
export const widthOf = (range: { lowPct: number; highPct: number } | undefined) => (range ? (range.highPct - range.lowPct) / 100 : undefined);

/** Width of a planned SOL-sided range of `bins` bins below the price. */
export const plannedWidth = (bins: number, binStep: number) => 1 - Math.pow(1 + binStep / 10000, -bins);
