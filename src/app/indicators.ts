/**
 * Price trend indicators, pure: EMA, ATR (Wilder) and Supertrend. Used on the position's own
 * timeframe (horizon.ts) for the trend chip and to confirm or soften volume alerts.
 */

export interface Ohlc {
  /** Candle open time, epoch seconds. */
  t: number;
  high: number;
  low: number;
  close: number;
}

/** Exponential moving average; the first `n - 1` values are undefined, the n-th is the simple mean. */
export function ema(values: number[], n: number): (number | undefined)[] {
  const out: (number | undefined)[] = new Array(values.length).fill(undefined);
  if (values.length < n || n < 1) return out;
  const k = 2 / (n + 1);
  let e = values.slice(0, n).reduce((s, v) => s + v, 0) / n;
  out[n - 1] = e;
  for (let i = n; i < values.length; i++) {
    e = values[i] * k + e * (1 - k);
    out[i] = e;
  }
  return out;
}

/** True range per candle (the first uses high - low). */
export function trueRange(c: Ohlc[]): number[] {
  return c.map((x, i) => (i === 0 ? x.high - x.low : Math.max(x.high - x.low, Math.abs(x.high - c[i - 1].close), Math.abs(x.low - c[i - 1].close))));
}

/** Wilder's ATR: the first value is the mean of n true ranges, then (prev × (n - 1) + TR) / n. */
export function atr(c: Ohlc[], n: number): (number | undefined)[] {
  const tr = trueRange(c);
  const out: (number | undefined)[] = new Array(c.length).fill(undefined);
  if (c.length < n) return out;
  let a = tr.slice(0, n).reduce((s, v) => s + v, 0) / n;
  out[n - 1] = a;
  for (let i = n; i < c.length; i++) {
    a = (a * (n - 1) + tr[i]) / n;
    out[i] = a;
  }
  return out;
}

export type TrendDir = 'up' | 'down';

/**
 * Supertrend (period n, multiplier m): bands at the candle's midpoint ± m × ATR that only tighten
 * while the trend holds; the trend flips when a close crosses the active band. The standard
 * TradingView definition.
 */
export function supertrend(c: Ohlc[], n = 10, m = 3): { dir: (TrendDir | undefined)[]; line: (number | undefined)[] } {
  const a = atr(c, n);
  const dir: (TrendDir | undefined)[] = new Array(c.length).fill(undefined);
  const line: (number | undefined)[] = new Array(c.length).fill(undefined);
  let upper = 0;
  let lower = 0;
  let d: TrendDir = 'up';
  for (let i = 0; i < c.length; i++) {
    const v = a[i];
    if (v === undefined) continue;
    const mid = (c[i].high + c[i].low) / 2;
    const bu = mid + m * v;
    const bl = mid - m * v;
    const prevClose = i > 0 ? c[i - 1].close : c[i].close;
    const first = dir[i - 1] === undefined;
    upper = first || bu < upper || prevClose > upper ? bu : upper;
    lower = first || bl > lower || prevClose < lower ? bl : lower;
    if (first) d = c[i].close >= mid ? 'up' : 'down';
    else if (d === 'up' && c[i].close < lower) d = 'down';
    else if (d === 'down' && c[i].close > upper) d = 'up';
    dir[i] = d;
    line[i] = d === 'up' ? lower : upper;
  }
  return { dir, line };
}

export interface TrendState {
  dir: TrendDir;
  /** Open time (epoch s) of the candle where the current direction began, if it began in view. */
  flippedAt?: number;
  /** Last close against the 20-period EMA. */
  aboveEma?: boolean;
  ema?: number;
  line?: number;
}

/** Where the trend stands on the last candle: Supertrend direction, when it flipped, and the close vs the 20 EMA. */
export function trendState(c: Ohlc[], n = 10, m = 3, emaN = 20): TrendState | undefined {
  const { dir, line } = supertrend(c, n, m);
  const last = c.length - 1;
  const d = dir[last];
  if (d === undefined) return undefined;
  let k = last;
  while (k > 0 && dir[k - 1] === d) k--;
  const e = ema(c.map((x) => x.close), emaN)[last];
  return { dir: d, flippedAt: k > 0 && dir[k - 1] !== undefined ? c[k].t : undefined, aboveEma: e === undefined ? undefined : c[last].close >= e, ema: e, line: line[last] };
}
