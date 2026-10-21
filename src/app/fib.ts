/**
 * ATH and Fibonacci retracement levels. Pure, for the recovery outlook (as small-weight inputs the
 * learning can promote or drop) and as TP / SL references on the card.
 *
 * A leg runs from a high down to the lowest point after it. The retracement level f sits at
 * low + f × (high − low): 0.382 means price has won back 38.2% of the fall.
 */

export const FIB_RATIOS = [0.236, 0.382, 0.5, 0.618, 0.786];

export interface Candle {
  t: number;
  high: number;
  low: number;
  close: number;
}

export interface Leg {
  high: number;
  low: number;
  /** Seconds since the high. */
  highAgoSec: number;
}

export interface FibRead {
  /** Share of the fall won back (0 = at the low, 1 = back at the high). */
  retrace: number;
  /** Nearest Fibonacci level price has held (bounced off and stayed above) or been rejected at. */
  held?: number;
  rejected?: number;
  /** Text like "0.42 of the fall back, between 0.382 and 0.5". */
  text: string;
}

/** The leg from the highest high in `candles` down to the lowest low after it. */
export function legOf(candles: Candle[]): Leg | undefined {
  if (candles.length < 3) return undefined;
  let hi = 0;
  candles.forEach((c, i) => {
    if (c.high > candles[hi].high) hi = i;
  });
  const after = candles.slice(hi);
  const low = Math.min(...after.map((c) => c.low));
  const last = candles[candles.length - 1];
  if (!(candles[hi].high > low)) return undefined;
  return { high: candles[hi].high, low, highAgoSec: last.t - candles[hi].t };
}

export const level = (leg: Leg, f: number) => leg.low + f * (leg.high - leg.low);

/**
 * Where `price` sits in the leg, and whether the most recent candles held or were rejected at a
 * level: held = a recent low came within `tol` of a level from above and price closed above it;
 * rejected = a recent high came within `tol` of a level from below and price is back under it.
 */
export function readFib(leg: Leg, price: number, recent: Candle[], tol = 0.02): FibRead {
  const retrace = (price - leg.low) / (leg.high - leg.low);
  const levels = FIB_RATIOS.map((f) => ({ f, p: level(leg, f) }));
  const recentLow = Math.min(...recent.map((c) => c.low));
  const recentHigh = Math.max(...recent.map((c) => c.high));
  const held = levels.filter((l) => price > l.p && recentLow <= l.p * (1 + tol) && recentLow >= l.p * (1 - tol)).pop();
  const rejected = levels.find((l) => price < l.p && recentHigh >= l.p * (1 - tol) && recentHigh <= l.p * (1 + tol));
  const below = [...levels].reverse().find((l) => l.p <= price);
  const above = levels.find((l) => l.p > price);
  const where =
    retrace < 0
      ? 'below the low'
      : retrace >= 1
        ? 'above the high'
        : below && above
          ? `between ${below.f} and ${above.f}`
          : below
            ? `above ${below.f}`
            : above
              ? `under ${above.f}`
              : '';
  const tail = held ? `, held ${held.f}` : rejected ? `, rejected at ${rejected.f}` : '';
  return { retrace, held: held?.f, rejected: rejected?.f, text: `${retrace.toFixed(2)} of the fall back, ${where}${tail}` };
}

export interface RefLevel {
  /** Price ratio to today's price. */
  ratio: number;
  label: string;
}

/** Nearest Fibonacci (or high) level above and below today's price, across the given legs. */
export function nearestLevels(legs: { leg: Leg; name: string }[], price: number): { above?: RefLevel; below?: RefLevel } {
  const all: RefLevel[] = [];
  for (const { leg, name } of legs) {
    for (const f of FIB_RATIOS) all.push({ ratio: level(leg, f) / price, label: `${f} retrace of the ${name} leg` });
    all.push({ ratio: leg.high / price, label: name === 'ATH' ? 'ATH' : `${name} high` });
  }
  const above = all.filter((l) => l.ratio > 1.005).sort((a, b) => a.ratio - b.ratio)[0];
  const below = all.filter((l) => l.ratio < 0.995).sort((a, b) => b.ratio - a.ratio)[0];
  return { above, below };
}
