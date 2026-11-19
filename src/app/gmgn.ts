/**
 * GMGN OpenAPI (openapi.gmgn.ai), read-only. Only used once a GMGN API key is entered in Settings;
 * without one nothing here runs. Read endpoints authenticate with the API key header plus a
 * timestamp and a random client id (as GMGN's own CLI does). Trading endpoints need a private-key
 * signature: this app never calls them and never asks for a private key.
 *
 * Response shapes follow GMGN's gmgn-cli source and skill docs: every response is
 * `{ code: 0, data }`; token/info has `stat`, `wallet_tags_stat` and `dev`; market/rank has `data.rank`.
 *
 * Rate limits are a leaky bucket per plan (Free 5/5, Plus 20/20, Pro 50/50: rate per second /
 * capacity) and each route has a weight: token info 1, token security 1, market rank 3, token top
 * holders 5. A route heavier than the plan's capacity answers 403 PLAN_UPGRADE_REQUIRED and can never
 * succeed on that plan. Calls made during a rate-limit ban extend it, so nothing is sent until it ends.
 */

import { recordCall } from './usage';

const HOST = 'https://openapi.gmgn.ai';

/** What GMGN adds to a token's risk picture. Percentages are 0-100. */
export interface GmgnStats {
  /** The token's creator (dev) wallet, from token info. */
  creator?: string;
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
    creator: typeof d?.dev?.creator_address === 'string' && d.dev.creator_address ? d.dev.creator_address : undefined,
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
export const WATCH_TAGS = ['kol', 'renowned', 'smart_degen', 'pump_smart', 'smart_money', 'smart', 'whale'];

/** Tagged holders (KOL / smart money) to watch, named by GMGN's name or tag. */
export function taggedHolders(list: GmgnHolder[]): { owner: string; name: string }[] {
  return list
    .filter((h) => h.tags?.some((t) => WATCH_TAGS.includes(t.toLowerCase())))
    .map((h) => {
      const tag = h.tags!.find((t) => WATCH_TAGS.includes(t.toLowerCase()))!.toLowerCase();
      return { owner: h.owner, name: h.name || `GMGN ${tag === 'renowned' ? 'KOL' : tag.replace('_', ' ')}` };
    });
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
/** The route costs more than the plan allows: it can never succeed on this plan. */
export class GmgnPlanLimited extends Error {}
/** A queued call that was dropped before it was sent (e.g. the check came out Skip). */
export class GmgnCancelled extends Error {}

/** Request weights per route (GMGN's docs). */
export const GMGN_WEIGHT: Record<string, number> = {
  '/v1/token/info': 1,
  '/v1/token/security': 1,
  '/v1/market/rank': 3,
  '/v1/market/token_top_holders': 5,
};

/** Who's asking: held positions first, then checks that could come out Open, then everything else. */
export const GMGN_HELD = 0;
export const GMGN_OPEN = 1;
export const GMGN_REST = 2;

export interface GmgnCallOpts {
  priority?: number;
  /** Lets queued calls be cancelled together (cancel(tag)). */
  tag?: string;
}

interface Job {
  path: string;
  query: Record<string, string | number>;
  weight: number;
  priority: number;
  seq: number;
  tag?: string;
  resolve: (v: any) => void;
  reject: (e: unknown) => void;
}

/**
 * One GMGN client for the whole app: a priority queue, a weighted leaky bucket sized to the plan, one
 * shared rate-limit pause, in-flight and cached results shared per URL, and per-route plan errors
 * remembered so they aren't retried.
 */
export class GmgnClient {
  private readonly cache = new Map<string, { at: number; value: Promise<any> }>();
  private readonly jobs: Job[] = [];
  private seq = 0;
  private pumping = false;
  private tokens: number;
  private lastRefill: number;
  private cooldownUntil = 0;
  /** Routes the plan can't use, with GMGN's message. */
  readonly unavailable = new Map<string, string>();
  /** Calls sent, and their total weight (for the efficiency readout). */
  sent = 0;
  sentWeight = 0;

  constructor(
    private readonly key: () => string,
    private readonly fetchFn: typeof fetch = (...a) => fetch(...a),
    private readonly now: () => number = Date.now,
    /** Plan rate = capacity (Free 5, Plus 20, Pro 50). */
    private readonly rate: () => number = () => 5,
    private readonly sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
  ) {
    this.tokens = rate();
    this.lastRefill = now();
  }

  get coolingDownUntil(): number {
    return this.cooldownUntil;
  }

  /** A read call. Repeats within `ttlMs` (and calls already in flight) share one result. */
  get(path: string, query: Record<string, string | number>, ttlMs: number, opts: GmgnCallOpts = {}): Promise<any> {
    const id = `${path}?${new URLSearchParams(Object.entries(query).map(([k, v]) => [k, String(v)]))}`;
    const hit = this.cache.get(id);
    if (hit && this.now() - hit.at < ttlMs) {
      recordCall(`${HOST}${path}`, 'cached');
      return hit.value;
    }
    const value = this.enqueue(path, query, opts);
    // Temporary: which fields GMGN sends (names only), to spot new ones such as Proxima bundles.
    value.then((d) => this.noteFields(path, d)).catch(() => undefined);
    this.cache.set(id, { at: this.now(), value });
    // Failures aren't kept: the next ask tries again (after any pause).
    value.catch(() => this.cache.delete(id));
    return value;
  }

  /** Temporary: where field-name lines go (the app sets it; tests leave it unset, so nothing is sent). */
  onFields?: (line: { path: string; fields: string[]; tags: string[] }) => void;
  private readonly fieldsSeen = new Map<string, { fields: Set<string>; tags: Set<string>; lines: number }>();
  /**
   * Temporary (to be removed once read): the field names in GMGN's answers and the holder tags it
   * uses, names only, no values or addresses. A line is written only when an answer brings names not
   * seen before this session (so a thin first answer doesn't use it up), at most 10 lines per endpoint.
   */
  private noteFields(path: string, d: unknown): void {
    if (!this.onFields) return;
    const seen = this.fieldsSeen.get(path) ?? { fields: new Set<string>(), tags: new Set<string>(), lines: 0 };
    this.fieldsSeen.set(path, seen);
    if (seen.lines >= 10) return;
    const { fields, tags } = fieldNames(d);
    const fresh = fields.some((f) => !seen.fields.has(f)) || tags.some((t) => !seen.tags.has(t));
    if (!fresh) return;
    fields.forEach((f) => seen.fields.add(f));
    tags.forEach((t) => seen.tags.add(t));
    seen.lines++;
    this.onFields({ path, fields: [...seen.fields].sort(), tags: [...seen.tags].sort() });
  }

  /** Drops queued (not yet sent) calls with this tag. */
  cancel(tag: string): void {
    for (let i = this.jobs.length - 1; i >= 0; i--) {
      if (this.jobs[i].tag === tag) this.jobs.splice(i, 1)[0].reject(new GmgnCancelled('GMGN call skipped.'));
    }
  }

  private enqueue(path: string, query: Record<string, string | number>, opts: GmgnCallOpts): Promise<any> {
    const weight = GMGN_WEIGHT[path] ?? 1;
    if (this.unavailable.has(path)) return Promise.reject(new GmgnPlanLimited(this.unavailable.get(path)!));
    if (weight > this.rate()) {
      const msg = `${path} costs ${weight} of GMGN's rate limit, more than your plan allows (${this.rate()}).`;
      this.unavailable.set(path, msg);
      return Promise.reject(new GmgnPlanLimited(msg));
    }
    return new Promise((resolve, reject) => {
      this.jobs.push({ path, query, weight, priority: opts.priority ?? GMGN_REST, seq: this.seq++, tag: opts.tag, resolve, reject });
      void this.pump();
    });
  }

  private refill(): void {
    const t = this.now();
    this.tokens = Math.min(this.rate(), this.tokens + ((t - this.lastRefill) / 1000) * this.rate());
    this.lastRefill = t;
  }

  /** Sends queued calls one at a time, highest priority first, as the bucket allows. */
  private async pump(): Promise<void> {
    if (this.pumping) return;
    this.pumping = true;
    try {
      while (this.jobs.length) {
        this.jobs.sort((a, b) => a.priority - b.priority || a.seq - b.seq);
        const job = this.jobs[0];
        if (this.now() < this.cooldownUntil) {
          // During a ban nothing is sent: every queued call fails now and is asked again later.
          for (const j of this.jobs.splice(0)) j.reject(new GmgnRateLimited(`GMGN rate limit: paused until ${new Date(this.cooldownUntil).toLocaleTimeString()}.`));
          break;
        }
        this.refill();
        if (this.tokens < job.weight) {
          await this.sleep(Math.ceil(((job.weight - this.tokens) / this.rate()) * 1000));
          continue;
        }
        this.jobs.shift();
        this.tokens -= job.weight;
        this.sent++;
        this.sentWeight += job.weight;
        try {
          job.resolve(await this.send(job.path, job.query));
        } catch (e) {
          job.reject(e);
        }
      }
    } finally {
      this.pumping = false;
    }
  }

  private async send(path: string, query: Record<string, string | number>): Promise<any> {
    const params = new URLSearchParams({
      ...Object.fromEntries(Object.entries(query).map(([k, v]) => [k, String(v)])),
      timestamp: String(Math.floor(this.now() / 1000)),
      client_id: crypto.randomUUID(),
    });
    let res: Response;
    try {
      res = await this.fetchFn(`${HOST}${path}?${params}`, { headers: { 'X-APIKEY': this.key() } });
    } catch {
      recordCall(`${HOST}${path}`, 'failed');
      throw new Error('Could not reach openapi.gmgn.ai (network, CORS or IPv6).');
    }
    const body = await res.json().catch(() => ({}));
    recordCall(`${HOST}${path}`, res.status === 429 || /RATE_LIMIT/.test(String(body?.error ?? '')) ? 'limited' : res.ok && body?.code === 0 ? 'sent' : 'failed');
    if (res.status === 429 || /RATE_LIMIT/.test(String(body?.error ?? ''))) {
      const reset = num(body?.reset_at) ?? num(res.headers.get('X-RateLimit-Reset'));
      this.cooldownUntil = reset ? reset * 1000 : this.now() + 60_000;
      this.tokens = 0;
      throw new GmgnRateLimited(`GMGN rate limit: paused until ${new Date(this.cooldownUntil).toLocaleTimeString()}.`);
    }
    if (res.status === 403 && /PLAN_UPGRADE_REQUIRED/.test(String(body?.error ?? '') + String(body?.message ?? ''))) {
      const msg = `GMGN: ${path} isn't available on your plan${body?.upgrade_message ? ` (${body.upgrade_message})` : ''}.`;
      this.unavailable.set(path, msg);
      throw new GmgnPlanLimited(msg);
    }
    if (res.status === 401 || res.status === 403) {
      throw new Error(`GMGN answered ${res.status}: check the API key${body?.error ? ` (${body.error})` : ''}. GMGN only accepts IPv4.`);
    }
    if (!res.ok || body?.code !== 0) throw new Error(`GMGN answered ${res.status}${body?.message ? `: ${body.message}` : ''}.`);
    return body.data;
  }

  /** Top holders with tags and how each was funded (GET /v1/market/token_top_holders, weight 5). */
  async topHolders(mint: string, opts: GmgnCallOpts = {}, limit = 20): Promise<GmgnHolder[]> {
    return parseHolders(await this.get('/v1/market/token_top_holders', { chain: 'sol', address: mint, limit, order_by: 'amount_percentage' }, 10 * 60_000, opts));
  }

  /**
   * Token info, security and the token's 1h trending rank, with each route's error kept (a missing
   * route no longer fails silently). Info and security are cached 10 minutes; the trending list (one
   * call shared by every token) 5 minutes. Fails only when info and security both fail.
   */
  async token(mint: string, opts: GmgnCallOpts = {}): Promise<{ stats: GmgnStats; errors: string[] }> {
    const [info, security, rank] = await Promise.allSettled([
      this.get('/v1/token/info', { chain: 'sol', address: mint }, 10 * 60_000, opts),
      this.get('/v1/token/security', { chain: 'sol', address: mint }, 10 * 60_000, opts),
      this.get('/v1/market/rank', { chain: 'sol', interval: '1h', limit: 100 }, 5 * 60_000, { ...opts, priority: Math.max(opts.priority ?? GMGN_REST, GMGN_OPEN) }),
    ]);
    const errors: string[] = [];
    const why = (name: string, r: PromiseSettledResult<unknown>) => {
      if (r.status === 'rejected' && !(r.reason instanceof GmgnCancelled)) errors.push(`${name}: ${(r.reason as Error)?.message ?? r.reason}`);
    };
    why('token info', info);
    why('token security', security);
    why('trending', rank);
    if (info.status === 'rejected' && security.status === 'rejected') throw info.reason;
    return {
      stats: mergeStats(
        info.status === 'fulfilled' ? parseInfo(info.value) : {},
        security.status === 'fulfilled' ? parseSecurity(security.value) : {},
        rank.status === 'fulfilled' ? rankOf(rank.value, mint) : {},
      ),
      errors,
    };
  }
}

const ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

/**
 * The field names in an answer (nested with dots, list items as []), and every string under a field
 * named tag/tags or *_tags* (word-wise, so "percentage" doesn't count) (holder tags such as sniper or bundler). Values are never kept, and
 * anything that looks like an address is dropped.
 */
export function fieldNames(d: unknown, max = 4): { fields: string[]; tags: string[] } {
  const fields = new Set<string>();
  const tags = new Set<string>();
  const walk = (x: unknown, prefix: string, depth: number, tagged: boolean) => {
    if (Array.isArray(x)) {
      for (const item of x.slice(0, 50)) walk(item, prefix + '[]', depth, tagged);
      return;
    }
    if (typeof x === 'string') {
      if (tagged && !ADDRESS.test(x) && x.length <= 40) tags.add(x);
      return;
    }
    if (!x || typeof x !== 'object' || depth >= max) return;
    for (const [k, v] of Object.entries(x)) {
      if (ADDRESS.test(k)) continue;
      const name = prefix ? `${prefix}.${k}` : k;
      fields.add(name);
      walk(v, name, depth + 1, tagged || /(^|_)tags?(_|$)/i.test(k));
    }
  };
  walk(d, '', 0, false);
  return { fields: [...fields].sort(), tags: [...tags].sort() };
}
