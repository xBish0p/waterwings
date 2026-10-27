// Shared GeckoTerminal access for every tab and copy of the app on this machine. GeckoTerminal's
// free API allows about 30 calls a minute per IP; one budget here (24 a minute, spread out, held
// positions first), cached answers, shared in-flight requests, and one pause after a 429 that
// honours Retry-After (which browsers can't read: a 429 there carries no CORS header).

const BASE = 'https://api.geckoterminal.com/api/v2/networks/solana/';
const MIN = 60_000;
/** At most this many requests wait for a slot, and none waits for the minute's budget longer than this. */
const MAX_QUEUED = 4;
const MAX_WAIT_MS = 3_000;

/** Only Solana pool/token candle and pool-list requests are forwarded. */
export function allowedPath(path) {
  return /^(pools|tokens)\/[1-9A-HJ-NP-Za-km-z]{32,44}(\/ohlcv\/(minute|hour|day)|\/pools)?$/.test(path);
}

/** How long an answer stays fresh (same rules as the app's own cache). */
export function ttlFor(url) {
  if (url.includes('/ohlcv/hour')) return 30 * MIN;
  if (url.includes('before_timestamp=')) return 24 * 60 * MIN;
  if (url.includes('/ohlcv/minute?aggregate=15')) return 5 * MIN;
  if (url.includes('/ohlcv/minute?aggregate=5')) return 2 * MIN;
  if (url.includes('/ohlcv/minute')) return 55_000;
  if (url.includes('/pools?')) return 10 * MIN;
  return MIN;
}

/** Retry-After as milliseconds (seconds or an HTTP date), else undefined. */
export function retryAfterMs(header, now = Date.now()) {
  if (!header) return undefined;
  const s = Number(header);
  if (Number.isFinite(s)) return Math.max(0, s * 1000);
  const t = Date.parse(header);
  return Number.isFinite(t) ? Math.max(0, t - now) : undefined;
}

export class GtProxy {
  constructor({ fetchFn = fetch, now = Date.now, sleep = (ms) => new Promise((ok) => setTimeout(ok, ms)), perMinute = 24, minGapMs = 1500, concurrent = 2 } = {}) {
    Object.assign(this, { fetchFn, now, sleep, perMinute, minGapMs, concurrent });
    this.cache = new Map();
    this.inFlight = new Map();
    this.queue = [];
    this.started = [];
    this.active = 0;
    this.seq = 0;
    this.pumping = false;
    this.pausedUntil = 0;
    this.strikes = 0;
    this.stats = { sent: 0, cached: 0, shared: 0, limited: 0 };
  }

  /**
   * GET one path. Resolves { status, body, retryAfterMs? }: 200 with the JSON, or 429 while paused
   * (the caller falls back to Meteora rather than waiting).
   */
  get(path, query, priority = 2) {
    const url = `${BASE}${path}${query ? `?${query}` : ''}`;
    const hit = this.cache.get(url);
    if (hit && this.now() - hit.at < ttlFor(url)) {
      this.stats.cached++;
      return Promise.resolve({ status: 200, body: hit.body });
    }
    if (this.inFlight.has(url)) {
      this.stats.shared++;
      return this.inFlight.get(url);
    }
    if (this.now() < this.pausedUntil) return Promise.resolve({ status: 429, body: { error: 'rate limited' }, retryAfterMs: this.pausedUntil - this.now() });
    // Busy (the minute's budget is spent, or a few already wait): answer at once rather than hold the
    // request. Held requests tie up the browser's few connections to this machine, which the RPC and
    // journal calls share; the app uses Meteora meanwhile.
    while (this.started.length && this.now() - this.started[0] >= MIN) this.started.shift();
    const budgetWait = this.started.length >= this.perMinute ? MIN - (this.now() - this.started[0]) : 0;
    if (this.queue.length >= MAX_QUEUED || budgetWait > MAX_WAIT_MS) {
      this.stats.busy = (this.stats.busy ?? 0) + 1;
      return Promise.resolve({ status: 429, body: { error: 'busy' }, retryAfterMs: Math.max(5_000, Math.min(budgetWait, 30_000)) });
    }
    const p = (async () => {
      await new Promise((start) => {
        this.queue.push({ priority, seq: this.seq++, start });
        this.queue.sort((a, b) => a.priority - b.priority || a.seq - b.seq);
        this.pump();
      });
      try {
        if (this.now() < this.pausedUntil) return { status: 429, body: { error: 'rate limited' }, retryAfterMs: this.pausedUntil - this.now() };
        this.stats.sent++;
        const res = await this.fetchFn(url, { headers: { accept: 'application/json', 'user-agent': 'lp-close-advisor (local, read-only)' } });
        if (res.status === 429) {
          this.stats.limited++;
          const pause = retryAfterMs(res.headers.get('retry-after'), this.now()) ?? Math.min(120_000, 30_000 * 2 ** this.strikes);
          this.strikes++;
          this.pausedUntil = Math.max(this.pausedUntil, this.now() + pause);
          return { status: 429, body: { error: 'rate limited' }, retryAfterMs: pause };
        }
        if (!res.ok) return { status: res.status, body: { error: `GeckoTerminal answered ${res.status}` } };
        const body = await res.json();
        this.strikes = 0;
        this.cache.set(url, { at: this.now(), body });
        if (this.cache.size > 2000) this.cache.delete(this.cache.keys().next().value);
        return { status: 200, body };
      } catch (e) {
        return { status: 502, body: { error: `GeckoTerminal unreachable: ${e?.message ?? e}` } };
      } finally {
        this.active--;
        this.pump();
      }
    })();
    this.inFlight.set(url, p);
    p.finally(() => this.inFlight.delete(url));
    return p;
  }

  pump() {
    if (this.pumping) return;
    this.pumping = true;
    (async () => {
      try {
        while (this.queue.length && this.active < this.concurrent) {
          const now = this.now();
          if (now < this.pausedUntil) {
            // Everyone waiting gets the pause answer at once (they fall back to Meteora).
            for (const w of this.queue.splice(0)) {
              this.active++;
              w.start();
            }
            break;
          }
          while (this.started.length && now - this.started[0] >= MIN) this.started.shift();
          if (this.started.length >= this.perMinute) {
            await this.sleep(MIN - (now - this.started[0]) + 5);
            continue;
          }
          const last = this.started.at(-1);
          if (last !== undefined && now - last < this.minGapMs) {
            await this.sleep(this.minGapMs - (now - last));
            continue;
          }
          this.started.push(now);
          this.active++;
          this.queue.shift().start();
        }
      } finally {
        this.pumping = false;
      }
    })();
  }
}
