/**
 * The market's daily volume rhythm. Meme volume runs higher in some hours (US morning to lunch,
 * 12-17 UTC) and lower in others (06-11 UTC), so "volume up 40% on the hour before" can be normal
 * for the time of day. The curve is the median hour-of-day shape of a basket of big, long-lived
 * meme pools over the last 3 weeks (GeckoTerminal hourly candles).
 *
 * Backtested on 5 weeks of history: it improves 1h-vs-6h comparisons by about 5% for memes (16% for
 * SOL pairs) and does nothing for minute-scale comparisons, which are driven by news. So the
 * adjusted pace is used in decisions only for windows of an hour or more.
 */

import { VolumePace } from './models';

/** Big, long-lived SOL meme pools (GeckoTerminal addresses). */
export const RHYTHM_BASKET: [string, string][] = [
  ['WIF', 'EP2ib6dYdEeqD8MfE2ezHCxX3kP3K2eLKkirfPm5eyMx'],
  ['POPCAT', 'FRhB8L7Y9Qq41qZXYLtC2nw8An1RJfLLxRF2x9RwLLMo'],
  ['Fartcoin', 'Bzc9NZfMqkXR6fz1DBph7BDf9BroyEf6pnzESP7v5iiw'],
  ['MEW', '879F697iuDJGMevRkRcnW21fcXiAeLJK1ffsw2ATebce'],
  ['Pnut', '4AZRPNEfCJ7iw28rJu5aUyeQhYcvdcNm8cswyL51AY9i'],
  ['GOAT', '9Tb2ohu5P16BpBarqd3N27WnkF51Ukfs8Z1GzzLDxVZW'],
  ['MOODENG', '22WrmyTj8x2TRVQen3fxxi2r4Rn6JDHWoMTpsSmn8RUd'],
  ['TRUMP', 'Ckp1kwZqosaLU1h3zWtuaMBubyWM7LX3cxYezRVin7p2'],
  ['JUP', 'C8Gr6AUuq9hEdSYJzoEpNcdjpojPZwqG5MtQbeouNNwg'],
];

/** Windows at least this long use the adjusted pace in decisions. */
export const RHYTHM_MIN_WINDOW_MIN = 60;

export interface MarketRhythm {
  /** When it was built, epoch ms. */
  builtAt: number;
  /** Relative volume by UTC hour (0-23), averaging 1. */
  hours: number[];
  /** The latest complete hour's market volume against normal for that hour (1 = normal). */
  nowVsNormal?: number;
  /** Start of that hour, epoch seconds. */
  nowHour?: number;
  pools: number;
  days: number;
}

const median = (xs: number[]) => {
  if (!xs.length) return undefined;
  const s = [...xs].sort((a, b) => a - b);
  return s[s.length >> 1];
};
const hourOf = (sec: number) => new Date(sec * 1000).getUTCHours();

/**
 * Builds the curve from hourly [timestamp, usdVolume] series, one per pool. Each pool's volume is
 * taken against its own trailing 7-day mean (so big and small pools count equally), the median
 * across pools gives a market index per hour, and the median of that index per UTC hour over the
 * last `days` gives the curve.
 */
export function buildRhythm(series: [number, number][][], nowMs: number, days = 21): MarketRhythm | undefined {
  const byHour = new Map<number, number[]>();
  let pools = 0;
  for (const raw of series) {
    const s = [...raw].sort((a, b) => a[0] - b[0]);
    if (s.length < 168 + 24) continue;
    pools++;
    let sum = s.slice(0, 168).reduce((a, x) => a + x[1], 0);
    for (let i = 168; i < s.length; i++) {
      const mean = sum / 168;
      if (mean > 0 && s[i][1] > 0) {
        const e = byHour.get(s[i][0]) ?? [];
        e.push(Math.log(s[i][1] / mean));
        byHour.set(s[i][0], e);
      }
      sum += s[i][1] - s[i - 168][1];
    }
  }
  if (pools < 3) return undefined;
  // Only hours most of the basket traded in.
  const index = [...byHour.entries()]
    .filter(([, e]) => e.length >= Math.ceil(pools / 2))
    .map(([t, e]) => [t, median(e)!] as [number, number])
    .sort((a, b) => a[0] - b[0]);
  const from = nowMs / 1000 - days * 86_400;
  const buckets: number[][] = Array.from({ length: 24 }, () => []);
  for (const [t, v] of index) if (t >= from) buckets[hourOf(t)].push(v);
  if (buckets.some((b) => b.length < 3)) return undefined;
  const raw = buckets.map((b) => Math.exp(median(b)!));
  const mean = raw.reduce((a, b) => a + b, 0) / 24;
  const hours = raw.map((x) => x / mean);
  // Latest complete hour vs normal for that hour.
  const last = index.filter(([t]) => t + 3600 <= nowMs / 1000).at(-1);
  const nowVsNormal = last ? Math.exp(last[1]) / raw[hourOf(last[0])] : undefined;
  return { builtAt: nowMs, hours, nowVsNormal, nowHour: last?.[0], pools, days };
}

/** Average curve level over [startSec, endSec), weighting each hour by the minutes covered. */
export function curveLevel(r: MarketRhythm, startSec: number, endSec: number): number {
  let sum = 0;
  let mins = 0;
  for (let t = startSec; t < endSec; ) {
    const next = Math.min(endSec, (Math.floor(t / 3600) + 1) * 3600);
    const m = (next - t) / 60;
    sum += r.hours[hourOf(t)] * m;
    mins += m;
    t = next;
  }
  return mins ? sum / mins : 1;
}

/** The ratio "recent vs baseline" that is normal for this time of day. */
export function normalRatio(r: MarketRhythm, pace: VolumePace, nowSec: number): number {
  const end = nowSec - pace.staleSec;
  const recentStart = end - pace.recentMinutes * 60;
  const baseStart = recentStart - pace.baseMinutes * 60;
  return curveLevel(r, recentStart, end) / curveLevel(r, baseStart, recentStart);
}

/** The pace with `normal` (the expected ratio now) filled in, when a curve is available. */
export function withNormal(pace: VolumePace | undefined, r: MarketRhythm | undefined, nowMs: number): VolumePace | undefined {
  if (!pace || !r) return pace;
  return { ...pace, normal: normalRatio(r, pace, Math.floor(nowMs / 1000)) };
}

/** Rough trading session for a UTC hour (US times assume daylight saving). */
export function sessionName(hourUtc: number, dayUtc: number): string {
  const weekend = dayUtc === 0 || dayUtc === 6 ? ' (weekend)' : '';
  const name =
    hourUtc < 5 ? 'Asia day' : hourUtc < 7 ? 'Asia evening' : hourUtc < 12 ? 'Europe morning' : hourUtc < 13 ? 'US open' : hourUtc < 17 ? 'US morning / lunch' : hourUtc < 21 ? 'US afternoon' : 'US evening';
  return name + weekend;
}

/** The next hour (within `withinMin`) the curve says is busy (>= 1.2× average), if any. */
export function busyHourAhead(r: MarketRhythm, nowMs: number, withinMin = 60): { hourUtc: number; inMin: number; level: number } | undefined {
  const now = nowMs / 1000;
  const curHour = hourOf(now);
  if (r.hours[curHour] >= 1.2) return undefined;
  const nextStart = (Math.floor(now / 3600) + 1) * 3600;
  const inMin = Math.round((nextStart - now) / 60);
  const h = hourOf(nextStart);
  return inMin <= withinMin && r.hours[h] >= 1.2 ? { hourUtc: h, inMin, level: r.hours[h] } : undefined;
}
