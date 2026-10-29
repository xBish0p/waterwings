import { setReuseHook } from './rate-gate';

/**
 * Request ledger: every outside call the app makes, by source and purpose, so Settings can show
 * calls per hour, how many were answered from a cache, and how many were refused (429). Counts
 * only, never URLs or addresses.
 */

export type UsageOutcome = 'sent' | 'cached' | 'limited' | 'failed';

/** A source (API) and what the call was for, from its URL or JSON-RPC method. */
export function classify(url: string, rpcMethod?: string): { source: string; purpose: string } {
  if (rpcMethod) return { source: 'Solana RPC', purpose: rpcMethod };
  let host = '';
  let path = url;
  try {
    const u = new URL(url, 'http://local');
    host = u.host;
    path = u.pathname + u.search;
  } catch {
    // Keep the raw string.
  }
  if (host.includes('geckoterminal') || path.startsWith('/api/journal/gt/')) {
    const p = path.replace('/api/journal/gt/', '/');
    if (/\/ohlcv\/minute\?aggregate=1&/.test(p) && /before_timestamp=/.test(p)) return { source: 'GeckoTerminal', purpose: '1m candles (past window)' };
    if (/\/ohlcv\/minute\?aggregate=1&/.test(p)) return { source: 'GeckoTerminal', purpose: '1m candles' };
    if (/\/ohlcv\/minute\?aggregate=5/.test(p)) return { source: 'GeckoTerminal', purpose: '5m candles' };
    if (/\/ohlcv\/minute\?aggregate=15/.test(p)) return { source: 'GeckoTerminal', purpose: '15m candles' };
    if (/\/ohlcv\/hour/.test(p)) return { source: 'GeckoTerminal', purpose: 'hourly candles' };
    if (/\/tokens\/[^/]+\/pools/.test(p)) return { source: 'GeckoTerminal', purpose: "token's pools" };
    if (/\/tokens\//.test(p)) return { source: 'GeckoTerminal', purpose: 'token' };
    return { source: 'GeckoTerminal', purpose: 'other' };
  }
  if (host.includes('meteora')) {
    if (/\/ohlcv/.test(path)) return { source: 'Meteora', purpose: 'candles' };
    if (/\/portfolio/.test(path)) return { source: 'Meteora', purpose: 'portfolio' };
    if (/\/positions\/[^/]+\/historical/.test(path)) return { source: 'Meteora', purpose: 'position history' };
    if (/\/pools\?/.test(path) && /filter_by=/.test(path)) return { source: 'Meteora', purpose: 'pools (batched)' };
    if (/\/pools\?/.test(path)) return { source: 'Meteora', purpose: 'pool search' };
    if (/\/pools\//.test(path)) return { source: 'Meteora', purpose: 'pool' };
    return { source: 'Meteora', purpose: 'other' };
  }
  if (host.includes('jup.ag')) {
    if (/\/price/.test(path)) return { source: 'Jupiter', purpose: 'price' };
    if (/toptrending/.test(path)) return { source: 'Jupiter', purpose: 'trending' };
    if (/\/search/.test(path)) return { source: 'Jupiter', purpose: /query=[^&]*(,|%2C)/i.test(path) ? 'token (batched)' : 'token' };
    return { source: 'Jupiter', purpose: 'other' };
  }
  if (path.startsWith('/api/journal/')) return { source: 'Journal server (this machine)', purpose: path.split('?')[0].replace('/api/journal/', '').split('/')[0] };
  if (host.includes('rugcheck')) return { source: 'RugCheck', purpose: 'report' };
  if (host.includes('solanatracker')) return { source: 'Solana Tracker', purpose: /bundlers/.test(path) ? 'bundlers' : 'token' };
  if (host.includes('gmgn')) return { source: 'GMGN', purpose: path.split('?')[0].replace('/v1/', '') };
  if (host.includes('coingecko')) return { source: 'CoinGecko', purpose: 'SOL price' };
  return { source: host || 'other', purpose: 'other' };
}

interface Counts {
  sent: number;
  cached: number;
  limited: number;
  failed: number;
}
const empty = (): Counts => ({ sent: 0, cached: 0, limited: 0, failed: 0 });

/** One minute's counts per source and purpose. */
interface Bucket {
  minute: number;
  counts: Map<string, Counts>;
}

const KEEP_MIN = 60;

export class UsageLedger {
  private readonly buckets: Bucket[] = [];
  private readonly total = new Map<string, Counts>();
  readonly since: number;
  /** Bumped on every record, for views that refresh on change. */
  version = 0;

  constructor(private readonly now: () => number = Date.now) {
    this.since = now();
  }

  record(source: string, purpose: string, outcome: UsageOutcome, n = 1): void {
    const minute = Math.floor(this.now() / 60_000);
    let b = this.buckets.at(-1);
    if (!b || b.minute !== minute) {
      b = { minute, counts: new Map() };
      this.buckets.push(b);
      while (this.buckets.length && this.buckets[0].minute <= minute - KEEP_MIN) this.buckets.shift();
    }
    const key = `${source}\u0000${purpose}`;
    for (const m of [b.counts, this.total]) {
      const c = m.get(key) ?? empty();
      c[outcome] += n;
      m.set(key, c);
    }
    this.version++;
  }

  /** Per source (with its purposes), over the last hour and since the app opened. */
  report(): UsageRow[] {
    const minute = Math.floor(this.now() / 60_000);
    const hour = new Map<string, Counts>();
    for (const b of this.buckets) {
      if (b.minute <= minute - KEEP_MIN) continue;
      for (const [k, c] of b.counts) {
        const h = hour.get(k) ?? empty();
        for (const o of ['sent', 'cached', 'limited', 'failed'] as const) h[o] += c[o];
        hour.set(k, h);
      }
    }
    const rows = new Map<string, UsageRow>();
    for (const [k, all] of this.total) {
      const [source, purpose] = k.split('\u0000');
      const row = rows.get(source) ?? { source, hour: empty(), all: empty(), purposes: [] };
      const h = hour.get(k) ?? empty();
      for (const o of ['sent', 'cached', 'limited', 'failed'] as const) {
        row.hour[o] += h[o];
        row.all[o] += all[o];
      }
      row.purposes.push({ purpose, hour: h, all: { ...all } });
      rows.set(source, row);
    }
    for (const r of rows.values()) r.purposes.sort((a, b) => b.hour.sent - a.hour.sent || b.all.sent - a.all.sent);
    return [...rows.values()].sort((a, b) => b.hour.sent - a.hour.sent || b.all.sent - a.all.sent);
  }

  /** Minutes covered by the hourly figures (less than 60 just after opening). */
  hourSpanMin(): number {
    return Math.min(KEEP_MIN, Math.max(1, Math.ceil((this.now() - this.since) / 60_000)));
  }
}

export interface UsageRow {
  source: string;
  hour: Counts;
  all: Counts;
  purposes: { purpose: string; hour: Counts; all: Counts }[];
}

/** The app's one ledger. */
export const usage = new UsageLedger();

/** A gate's reuse key: a URL, or 'p '/'b ' plus a JSON-RPC body (or 'p <url> <body>'). */
export function reuseKey(host: string, key: string): { url: string; method?: string } {
  const json = key.indexOf('{');
  if (/^[pb] /.test(key) && json >= 0) {
    try {
      return { url: 'rpc', method: String(JSON.parse(key.slice(json)).method ?? 'rpc') };
    } catch {
      return { url: 'rpc', method: 'rpc' };
    }
  }
  return { url: key.startsWith('http') ? key : `https://${host.toLowerCase()}/${key}` };
}

/** Records a call by its URL (or JSON-RPC method). */
export function recordCall(url: string, outcome: UsageOutcome, rpcMethod?: string, n = 1): void {
  const { source, purpose } = classify(url, rpcMethod);
  usage.record(source, purpose, outcome, n);
}

setReuseHook((host, key) => {
  const r = reuseKey(host, key);
  recordCall(r.url, 'cached', r.method);
});
