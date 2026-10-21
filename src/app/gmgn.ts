/**
 * GMGN OpenAPI (openapi.gmgn.ai), read-only. Only used once a GMGN API key is entered in Settings;
 * without one nothing here runs. Read endpoints authenticate with the API key header plus a
 * timestamp and a random client id (as GMGN's own CLI does). Trading endpoints need a private-key
 * signature: this app never calls them and never asks for a private key.
 *
 * Response shapes follow GMGN's gmgn-cli source and skill docs: every response is
 * `{ code: 0, data }`; token/info has `stat` and `wallet_tags_stat`; market/rank has `data.rank`.
 */

const HOST = 'https://openapi.gmgn.ai';

/** What GMGN adds to a token's risk picture. Percentages are 0-100. */
export interface GmgnStats {
  holderCount?: number;
  top10Pct?: number;
  freshWalletPct?: number;
  /** Share of volume from rat (insider/sneak) traders. */
  ratTraderPct?: number;
  /** Share of volume from bundler bots. */
  bundlerTraderPct?: number;
  insiderHoldPct?: number;
  smartWallets?: number;
  kolWallets?: number;
  sniperWallets?: number;
  /** 0-1, above 0.3 is high risk per GMGN. */
  rugRatio?: number;
  washTrading?: boolean;
  /** Position in GMGN's 1h Solana trending list (1 = hottest), if listed. */
  trendRank?: number;
  hotLevel?: number;
}

const num = (v: unknown): number | undefined => {
  const n = typeof v === 'number' ? v : parseFloat(String(v ?? ''));
  return Number.isFinite(n) ? n : undefined;
};
const pct = (v: unknown) => {
  const n = num(v);
  return n === undefined ? undefined : n * 100;
};

export function parseInfo(d: any): GmgnStats {
  const s = d?.stat ?? {};
  const w = d?.wallet_tags_stat ?? {};
  return {
    holderCount: num(d?.holder_count ?? s.holder_count),
    top10Pct: pct(s.top_10_holder_rate ?? d?.dev?.top_10_holder_rate),
    freshWalletPct: pct(s.fresh_wallet_rate),
    ratTraderPct: pct(s.top_rat_trader_percentage),
    bundlerTraderPct: pct(s.top_bundler_trader_percentage),
    smartWallets: num(w.smart_wallets),
    kolWallets: num(w.renowned_wallets),
    sniperWallets: num(w.sniper_wallets),
  };
}

export function parseSecurity(d: any): GmgnStats {
  return {
    rugRatio: num(d?.rug_ratio),
    washTrading: typeof d?.is_wash_trading === 'boolean' ? d.is_wash_trading : undefined,
    insiderHoldPct: pct(d?.suspected_insider_hold_rate),
    ratTraderPct: pct(d?.rat_trader_amount_rate),
    bundlerTraderPct: pct(d?.bundler_trader_amount_rate),
  };
}

export function rankOf(d: any, mint: string): Pick<GmgnStats, 'trendRank' | 'hotLevel' | 'smartWallets' | 'kolWallets'> {
  const list: any[] = Array.isArray(d?.rank) ? d.rank : [];
  const i = list.findIndex((x) => x?.address === mint);
  if (i < 0) return {};
  const it = list[i];
  return {
    trendRank: num(it.rank) ?? i + 1,
    hotLevel: num(it.hot_level),
    smartWallets: num(it.smart_degen_count),
    kolWallets: num(it.renowned_count),
  };
}

/** Merge GMGN parts: the first defined value wins, except percentages where the higher wins. */
export function mergeStats(...parts: GmgnStats[]): GmgnStats {
  const out: any = {};
  for (const p of parts) {
    for (const [k, v] of Object.entries(p)) {
      if (v === undefined) continue;
      if (out[k] === undefined || (k.endsWith('Pct') && typeof v === 'number' && v > out[k])) out[k] = v;
    }
  }
  return out;
}

/**
 * GMGN top holders with how each wallet was first funded (cluster.ts). Field names follow GMGN's
 * web holder list (`native_transfer` = the wallet's first SOL funding) and are not yet verified
 * against the OpenAPI: every field is optional and anything missing is simply left out.
 */
export interface GmgnHolder {
  owner: string;
  /** % of supply, 0-100. */
  pct?: number;
  amount?: number;
  funder?: string;
  fundAmountSol?: number;
  /** Epoch seconds. */
  fundedAt?: number;
  /** When the wallet started holding, epoch seconds. */
  firstAt?: number;
  /** GMGN wallet tags (e.g. kol, smart_degen) and display name, when tagged. */
  tags?: string[];
  name?: string;
}

/** GMGN tags that make a holder worth watching. */
export const WATCH_TAGS = ['kol', 'smart_degen', 'smart_money', 'smart', 'whale'];

/** Tagged holders (KOL / smart money) to watch, named by GMGN's name or tag. */
export function taggedHolders(list: GmgnHolder[]): { owner: string; name: string }[] {
  return list
    .filter((h) => h.tags?.some((t) => WATCH_TAGS.includes(t.toLowerCase())))
    .map((h) => ({ owner: h.owner, name: h.name || `GMGN ${h.tags!.find((t) => WATCH_TAGS.includes(t.toLowerCase()))!.toLowerCase().replace('_', ' ')}` }));
}

export function parseHolders(d: any): GmgnHolder[] {
  const list: any[] = Array.isArray(d) ? d : (d?.list ?? d?.holders ?? d?.items ?? []);
  const out: GmgnHolder[] = [];
  for (const h of list) {
    const owner = h?.address ?? h?.wallet_address ?? h?.owner;
    if (typeof owner !== 'string') continue;
    const nt = h.native_transfer ?? h.funding ?? {};
    let fundAmountSol = num(nt.amount ?? nt.sol_amount);
    // Lamports when it's clearly too big to be SOL.
    if (fundAmountSol !== undefined && fundAmountSol > 1e6) fundAmountSol /= 1e9;
    const share = num(h.amount_percentage ?? h.percentage);
    out.push({
      owner,
      pct: share === undefined ? undefined : share <= 1 ? share * 100 : share,
      amount: num(h.amount_cur ?? h.balance ?? h.amount),
      funder: typeof (nt.from_address ?? nt.from) === 'string' ? (nt.from_address ?? nt.from) : undefined,
      fundAmountSol,
      fundedAt: num(nt.timestamp ?? nt.block_timestamp),
      firstAt: num(h.start_holding_at ?? h.first_buy_at),
      tags: Array.isArray(h.tags) ? h.tags.map(String) : Array.isArray(h.maker_token_tags) ? h.maker_token_tags.map(String) : undefined,
      name: typeof (h.twitter_name ?? h.name) === 'string' ? (h.twitter_name ?? h.name) : undefined,
    });
  }
  return out;
}

export class GmgnRateLimited extends Error {}

/**
 * Small client with a one-at-a-time queue, a per-URL cache and a cooldown. GMGN's limit is a few
 * requests per burst, and requests sent while rate-limited extend the ban, so after a 429 nothing
 * is sent until the reset time.
 */
export class GmgnClient {
  private queue: Promise<unknown> = Promise.resolve();
  private readonly cache = new Map<string, { at: number; value: Promise<any> }>();
  private cooldownUntil = 0;

  constructor(
    private readonly key: () => string,
    private readonly fetchFn: typeof fetch = (...a) => fetch(...a),
    private readonly now: () => number = Date.now,
  ) {}

  get coolingDownUntil(): number {
    return this.cooldownUntil;
  }

  get(path: string, query: Record<string, string | number>, ttlMs: number): Promise<any> {
    const id = `${path}?${new URLSearchParams(Object.entries(query).map(([k, v]) => [k, String(v)]))}`;
    const hit = this.cache.get(id);
    if (hit && this.now() - hit.at < ttlMs) return hit.value;
    const value = (this.queue = this.queue.catch(() => undefined).then(() => this.send(path, query)));
    this.cache.set(id, { at: this.now(), value });
    value.catch(() => this.cache.delete(id));
    return value;
  }

  private async send(path: string, query: Record<string, string | number>): Promise<any> {
    if (this.now() < this.cooldownUntil) {
      throw new GmgnRateLimited(`GMGN rate limit: paused until ${new Date(this.cooldownUntil).toLocaleTimeString()}.`);
    }
    const params = new URLSearchParams({
      ...Object.fromEntries(Object.entries(query).map(([k, v]) => [k, String(v)])),
      timestamp: String(Math.floor(this.now() / 1000)),
      client_id: crypto.randomUUID(),
    });
    let res: Response;
    try {
      res = await this.fetchFn(`${HOST}${path}?${params}`, { headers: { 'X-APIKEY': this.key() } });
    } catch {
      throw new Error('Could not reach openapi.gmgn.ai (network, CORS or IPv6).');
    }
    const body = await res.json().catch(() => ({}));
    if (res.status === 429 || /RATE_LIMIT/.test(String(body?.error ?? ''))) {
      const reset = num(body?.reset_at) ?? num(res.headers.get('X-RateLimit-Reset'));
      this.cooldownUntil = reset ? reset * 1000 : this.now() + 60_000;
      throw new GmgnRateLimited(`GMGN rate limit: paused until ${new Date(this.cooldownUntil).toLocaleTimeString()}.`);
    }
    if (res.status === 401 || res.status === 403) {
      throw new Error(`GMGN answered ${res.status}: check the API key${body?.error ? ` (${body.error})` : ''}. GMGN only accepts IPv4.`);
    }
    if (!res.ok || body?.code !== 0) throw new Error(`GMGN answered ${res.status}${body?.message ? `: ${body.message}` : ''}.`);
    return body.data;
  }

  /** Top holders with their funding (endpoint path unverified until a key is set up). */
  async topHolders(mint: string, limit = 20): Promise<GmgnHolder[]> {
    return parseHolders(await this.get('/v1/token/top_holders', { chain: 'sol', address: mint, limit }, 10 * 60_000));
  }

  /** Everything GMGN knows about one Solana token: info, security and its 1h trending rank. */
  async token(mint: string): Promise<GmgnStats> {
    const [info, security, rank] = await Promise.allSettled([
      this.get('/v1/token/info', { chain: 'sol', address: mint }, 60_000),
      this.get('/v1/token/security', { chain: 'sol', address: mint }, 60_000),
      // One trending list per 30s, shared by every token.
      this.get('/v1/market/rank', { chain: 'sol', interval: '1h', limit: 100 }, 30_000),
    ]);
    if (info.status === 'rejected' && security.status === 'rejected') throw info.reason;
    return mergeStats(
      info.status === 'fulfilled' ? parseInfo(info.value) : {},
      security.status === 'fulfilled' ? parseSecurity(security.value) : {},
      rank.status === 'fulfilled' ? rankOf(rank.value, mint) : {},
    );
  }
}
