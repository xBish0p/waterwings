import { getJson } from './http';
import { PRIORITY_REST, RateGate } from './rate-gate';

/**
 * GeckoTerminal's free API allows about 30 calls a minute per IP, shared by every tab and copy of
 * the app. All GeckoTerminal calls go through this one gate: 24 a minute, spread out, held
 * positions first, answers cached (1m candles for 55s, hourly for 30 min, pool lists for 10 min).
 * While it's paused after a rate limit, calls fail straight away so callers use Meteora instead.
 */
export const geckoGate = new RateGate('GeckoTerminal', { perMinute: 24, concurrent: 2, minGapMs: 1500, pauseMs: 30_000, maxPauseMs: 120_000 });

/** How long an answer stays fresh, by kind of request. */
export function geckoTtl(url: string): number {
  if (url.includes('/ohlcv/hour')) return 30 * 60_000;
  if (url.includes('before_timestamp=')) return 24 * 3600_000; // A fixed window in the past never changes.
  if (url.includes('/ohlcv/minute?aggregate=15')) return 5 * 60_000;
  if (url.includes('/ohlcv/minute?aggregate=5')) return 2 * 60_000;
  if (url.includes('/ohlcv/minute')) return 55_000;
  if (url.includes('/pools?')) return 10 * 60_000;
  return 60_000;
}

/**
 * A 429 from GeckoTerminal carries no CORS header, so the browser reports it as a network/CORS
 * failure: treat both as the rate limit.
 */
export function isGeckoLimit(e: unknown): boolean {
  const m = String((e as { message?: string })?.message ?? e);
  return /answered 429|network or CORS/.test(m);
}

export function geckoJson<T>(url: string, priority = PRIORITY_REST): Promise<T> {
  // During a pause calls fail at once, so candles fall back to Meteora instead of waiting.
  return geckoGate.run<T>(url, () => getJson<T>(url), { priority, ttlMs: geckoTtl(url), failFast: true }, isGeckoLimit);
}
