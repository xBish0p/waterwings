import { getJson } from './http';
import { PRIORITY_REST, RateGate, RateLimited } from './rate-gate';
import { recordCall } from './usage';

/**
 * GeckoTerminal's free API allows about 30 calls a minute per IP, shared by every tab and copy of
 * the app. Calls go through the journal server (server/gt-proxy.mjs) when it's running: one budget
 * and cache for the whole machine, and it can read Retry-After. Without it, this tab's own gate:
 * 24 a minute, spread out, held positions first, answers cached (1m candles for 55s, hourly for
 * 30 min, pool lists for 10 min). Either way, while paused after a rate limit calls fail straight
 * away so callers use Meteora instead.
 */
const directGate = new RateGate('GeckoTerminal', { perMinute: 24, concurrent: 2, minGapMs: 1500, pauseMs: 30_000, maxPauseMs: 120_000 });
/** Through the journal server: only this tab's cache and in-flight sharing (the server keeps the budget). */
const viaServerGate = new RateGate('GeckoTerminal', { perMinute: 600, concurrent: 4, pauseMs: 30_000, maxPauseMs: 120_000 });

/** For the header's "rate limited" note: paused until the later of the two. */
export const geckoGate = {
  host: 'GeckoTerminal',
  get pausedUntil(): number {
    return Math.max(directGate.pausedUntil, viaServerGate.pausedUntil);
  },
};

const BASE = 'https://api.geckoterminal.com/api/v2/networks/solana/';
/** Whether the journal server has the GeckoTerminal route; tried again every 5 minutes when it hadn't. */
let server: { ok: boolean; at: number } | undefined;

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

/** The journal server said 429: wait what it says (it read GeckoTerminal's Retry-After). */
class ServerLimited extends Error {
  constructor(readonly retryMs: number) {
    super('GeckoTerminal answered 429 (via the journal server).');
  }
}
/** The journal server isn't there (not running, or an older one without the route). */
class NoServer extends Error {}

async function viaServer<T>(url: string, priority: number): Promise<T> {
  const [path, query = ''] = url.slice(BASE.length).split('?');
  let res: Response;
  try {
    res = await fetch(`/api/journal/gt/${path}?${query}${query ? '&' : ''}_p=${priority}`, { headers: { accept: 'application/json' } });
  } catch {
    throw new NoServer();
  }
  if (res.status === 404 || res.status === 500 || res.status === 503 || res.status === 504) throw new NoServer();
  recordCall(url, res.status === 429 ? 'limited' : res.ok ? 'sent' : 'failed');
  if (res.status === 429) throw new ServerLimited(Number(res.headers.get('retry-after') ?? 30) * 1000);
  if (!res.ok) throw new Error(`api.geckoterminal.com answered ${res.status}.`);
  return res.json() as Promise<T>;
}

export async function geckoJson<T>(url: string, priority = PRIORITY_REST): Promise<T> {
  const now = Date.now();
  if (url.startsWith(BASE) && (!server || server.ok || now - server.at > 5 * 60_000)) {
    try {
      const v = await viaServerGate.run<T>(url, () => viaServer<T>(url, priority), { priority, ttlMs: geckoTtl(url), failFast: true }, (e) => {
        if (e instanceof ServerLimited) viaServerGate.trip(e.retryMs, true);
        return false;
      });
      server = { ok: true, at: now };
      return v;
    } catch (e) {
      if (e instanceof ServerLimited || e instanceof RateLimited) throw new RateLimited('GeckoTerminal', viaServerGate.pausedUntil);
      if (!(e instanceof NoServer)) throw e;
      server = { ok: false, at: now };
    }
  }
  // This tab's own gate. During a pause calls fail at once, so candles fall back to Meteora.
  return directGate.run<T>(url, () => getJson<T>(url), { priority, ttlMs: geckoTtl(url), failFast: true }, isGeckoLimit);
}
