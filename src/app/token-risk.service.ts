import { Injectable, inject } from '@angular/core';
import { FlowStats, MarketStats, TokenRisk } from './models';
import { SettingsService } from './settings.service';
import { getJson } from './http';
import { GMGN_REST, GmgnCallOpts, GmgnStats } from './gmgn';
import { GmgnService } from './gmgn.service';
import { StResult, StService } from './st.service';
import { StReason } from './st-budget';

/** GMGN's part of a token's risk: the stats (with any per-route errors), or why it's missing. */
export type GmgnResult = { ok: true; stats: GmgnStats; errors: string[] } | { ok: false; message: string };

/** How long GMGN stats are reused for a token (held positions refresh this often). */
const GMGN_TTL_MS = 10 * 60_000;

/** Majors and stables: holder-concentration checks are noise for these. */
const SKIP = new Set([
  'So11111111111111111111111111111111111111112', // SOL
  'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', // USDC
  'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB', // USDT
  'J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn', // JitoSOL
  'mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So', // mSOL
  'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN', // JUP
]);

/**
 * One source of token risk data. Each provider fills in what it knows; the service merges them.
 * Add a new source by implementing this and listing it in `providers`.
 */
interface RiskProvider {
  name: string;
  enabled(): boolean;
  fetch(mint: string): Promise<Partial<TokenRisk>>;
}

const num = (v: unknown): number | undefined => {
  const n = typeof v === 'number' ? v : parseFloat(String(v ?? ''));
  return Number.isFinite(n) ? n : undefined;
};

/** RugCheck: free, no key. Risk score, flags, top holders, insider networks, LP lock. */
const rugcheck: RiskProvider = {
  name: 'RugCheck',
  enabled: () => true,
  async fetch(mint) {
    const r = await getJson<any>(`https://api.rugcheck.xyz/v1/tokens/${mint}/report`);
    const top10 = (r.topHolders ?? []).slice(0, 10).reduce((s: number, h: any) => s + (num(h.pct) ?? 0), 0);
    const insiderNetworks = Array.isArray(r.insiderNetworks) ? r.insiderNetworks : [];
    return {
      symbol: r.tokenMeta?.symbol,
      rugScore: num(r.score_normalised),
      topHoldersPct: top10 || undefined,
      insiderClusters: insiderNetworks.length || num(r.graphInsidersDetected),
      mintAuthorityActive: r.token?.mintAuthority ? true : undefined,
      freezeAuthorityActive: r.token?.freezeAuthority ? true : undefined,
      lpLockedPct: num(r.markets?.[0]?.lp?.lpLockedPct),
      flags: (r.risks ?? [])
        .filter((k: any) => k.level === 'danger')
        .map((k: any) => `RugCheck flags "${k.name}"${k.value ? ` (${k.value})` : ''}.`),
    };
  },
};

const flow = (s: any): FlowStats | undefined =>
  s
    ? {
        priceChange: num(s.priceChange),
        holderChange: num(s.holderChange),
        buyVolume: num(s.buyVolume),
        sellVolume: num(s.sellVolume),
        numNetBuyers: num(s.numNetBuyers),
        numOrganicBuyers: num(s.numOrganicBuyers),
      }
    : undefined;

/**
 * Jupiter Tokens v2: organic score (real vs bot volume), top holder and dev %, authorities, and
 * holder count plus 5m/1h/6h/24h holder change and buy/sell flow.
 */
function jupiter(key: () => string): RiskProvider {
  // Jupiter's 1h top-trending list (keyless), fetched at most once a minute and shared by all tokens.
  let trending: { at: number; list: Promise<string[]> } | undefined;
  const trendingList = () => {
    if (!trending || Date.now() - trending.at > 60_000) {
      const list = getJson<any[]>('https://lite-api.jup.ag/tokens/v2/toptrending/1h?limit=100')
        .then((l) => l.map((t) => t.id as string))
        .catch(() => [] as string[]);
      trending = { at: Date.now(), list };
    }
    return trending.list;
  };
  // Token lookups asked for together (a refresh loads every held token at once) go in one search
  // (comma-separated mints, up to 50); a failed batch falls back to one search per token.
  const search = (mints: string[]) => {
    const k = key();
    const q = mints.join(',');
    const url = k ? `https://api.jup.ag/tokens/v2/search?query=${q}` : `https://lite-api.jup.ag/tokens/v2/search?query=${q}`;
    return getJson<any[]>(url, k ? { 'x-api-key': k } : {});
  };
  let waiting: { mint: string; ok: (v: any[]) => void; fail: (e: unknown) => void }[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  const flush = async () => {
    timer = undefined;
    const batch = waiting;
    waiting = [];
    const mints = [...new Set(batch.map((w) => w.mint))];
    for (let i = 0; i < mints.length; i += 50) {
      const chunk = mints.slice(i, i + 50);
      const mine = batch.filter((w) => chunk.includes(w.mint));
      try {
        const list = await search(chunk);
        mine.forEach((w) => w.ok(list));
      } catch (e) {
        if (chunk.length === 1) mine.forEach((w) => w.fail(e));
        else await Promise.all(mine.map((w) => search([w.mint]).then(w.ok, w.fail)));
      }
    }
  };
  const lookup = (mint: string) =>
    new Promise<any[]>((ok, fail) => {
      waiting.push({ mint, ok, fail });
      timer ??= setTimeout(() => void flush(), 20);
    });
  return {
    name: 'Jupiter',
    enabled: () => true,
    async fetch(mint) {
      const [trend, list] = await Promise.all([trendingList(), lookup(mint)]);
      const rank = trend.indexOf(mint);
      const t = list.find((x) => x.id === mint);
      if (!t) return {};
      const a = t.audit ?? {};
      return {
        symbol: t.symbol,
        logo: typeof t.icon === 'string' && /^https:\/\//.test(t.icon) ? t.icon : undefined,
        organicScore: num(t.organicScore),
        topHoldersPct: num(a.topHoldersPercentage),
        devPct: num(a.devBalancePercentage),
        mintAuthorityActive: a.mintAuthorityDisabled === false ? true : undefined,
        freezeAuthorityActive: a.freezeAuthorityDisabled === false ? true : undefined,
        priceChange24h: num(t.stats24h?.priceChange),
        jupTrendRank: rank >= 0 ? rank + 1 : undefined,
        mcapUsd: num(t.mcap) ?? num(t.fdv),
        tokenCreatedAt: Date.parse(t.firstPool?.createdAt ?? t.createdAt ?? '') || undefined,
        market: {
          holderCount: num(t.holderCount),
          stats: { '5m': flow(t.stats5m), '1h': flow(t.stats1h), '6h': flow(t.stats6h), '24h': flow(t.stats24h) },
        } satisfies MarketStats,
        flags: a.isSus ? ['Jupiter marks this token as suspicious.'] : [],
      };
    },
  };
}

@Injectable({ providedIn: 'root' })
export class TokenRiskService {
  private readonly settings = inject(SettingsService);
  private readonly gmgn = inject(GmgnService);
  private readonly st = inject(StService);
  private readonly cache = new Map<string, Promise<TokenRisk>>();
  /** GMGN per token, kept 10 minutes when it arrived; a failure is never kept. */
  private readonly gmgnCache = new Map<string, { at: number; value: Promise<GmgnResult> }>();

  private readonly providers: RiskProvider[] = [
    rugcheck,
    jupiter(() => this.settings.keys().jupiter),
  ];

  shouldCheck(mint: string): boolean {
    return !SKIP.has(mint);
  }

  /**
   * Merged risk for a mint. The free sources are cached per page load; GMGN (with a key) is added
   * from its own 10-minute cache, so held positions refresh it and a failed fetch is tried again.
   * `gmgn: 'skip'` leaves GMGN out (a Pool check asks for it only if the call isn't already Skip).
   * `st` says why Solana Tracker may be fetched (st-budget.ts); without it, none is added.
   */
  get(mint: string, opts: GmgnCallOpts & { gmgn?: 'include' | 'skip'; st?: StReason } = {}): Promise<TokenRisk> {
    let base = this.cache.get(mint);
    if (!base) {
      base = this.load(mint);
      this.cache.set(mint, base);
    }
    const st = opts.st ? this.stFor(mint, opts.st) : Promise.resolve(undefined);
    const withSt = Promise.all([base, st]).then(([b, s]) => this.withSt(b, s));
    if (!this.gmgn.enabled) return withSt.then((b) => ({ ...b, gmgnStatus: { state: 'off' } }));
    if (opts.gmgn === 'skip') return withSt.then((b) => ({ ...b, gmgnStatus: { state: 'skipped' } }));
    return Promise.all([withSt, this.gmgnFor(mint, opts)]).then(([b, g]) => this.withGmgn(b, g));
  }

  /** Solana Tracker holder data for a token, fetched only if it's due for this reason (else the last data). */
  stFor(mint: string, reason: StReason, urgent = false): Promise<StResult> {
    return this.st.fetch(mint, reason, Date.now(), urgent);
  }

  /** A token's risk with Solana Tracker merged in (percentages: the higher wins), or why it's missing. */
  withSt(b: TokenRisk, s: StResult | undefined): TokenRisk {
    if (!this.st.enabled) return { ...b, stStatus: { state: 'off' } };
    if (!s) return { ...b, stStatus: { state: 'none' } };
    if (!s.ok) return { ...b, stStatus: { state: s.paused ? 'paused' : 'missing', message: s.message } };
    const higher = (a?: number, c?: number) => (a === undefined ? c : c === undefined ? a : Math.max(a, c));
    const r = s.risk;
    return {
      ...b,
      bundlersPct: higher(b.bundlersPct, r.bundlersPct),
      snipersPct: higher(b.snipersPct, r.snipersPct),
      insidersPct: higher(b.insidersPct, r.insidersPct),
      devPct: higher(b.devPct, r.devPct),
      sources: [...b.sources.filter((x) => x !== 'Solana Tracker'), 'Solana Tracker'],
      flags: [...b.flags, ...(r.flags ?? [])],
      errors: [...b.errors, ...(r.errors ?? [])],
      stStatus: { state: 'ok', at: s.at },
    };
  }

  /** GMGN for one token (queued at the given priority), from the cache when it's fresh. */
  gmgnFor(mint: string, opts: GmgnCallOpts = {}): Promise<GmgnResult> {
    const hit = this.gmgnCache.get(mint);
    if (hit && Date.now() - hit.at < GMGN_TTL_MS) return hit.value;
    const value: Promise<GmgnResult> = this.gmgn.client
      .token(mint, { priority: opts.priority ?? GMGN_REST, tag: opts.tag })
      .then((r) => ({ ok: true as const, stats: r.stats, errors: r.errors }))
      .catch((e) => {
        this.gmgnCache.delete(mint);
        return { ok: false as const, message: String(e?.message ?? e) };
      });
    this.gmgnCache.set(mint, { at: Date.now(), value });
    return value;
  }

  /** A token's risk with GMGN merged in (or marked missing, with the reason). */
  withGmgn(b: TokenRisk, g: GmgnResult): TokenRisk {
    if (!g.ok) return { ...b, errors: [...b.errors.filter((e) => !e.startsWith('GMGN')), `GMGN: ${g.message}`], gmgnStatus: { state: 'missing', message: g.message } };
    const s = g.stats;
    const higher = (a?: number, c?: number) => (a === undefined ? c : c === undefined ? a : Math.max(a, c));
    return {
      ...b,
      gmgn: s,
      topHoldersPct: higher(b.topHoldersPct, s.top10Pct),
      insidersPct: higher(b.insidersPct, s.insiderHoldPct),
      sources: [...b.sources.filter((x) => x !== 'GMGN'), 'GMGN'],
      flags: [...b.flags, ...(s.washTrading ? ['GMGN detects wash trading.'] : [])],
      errors: [...b.errors.filter((e) => !e.startsWith('GMGN')), ...g.errors.map((e) => `GMGN ${e}`)],
      gmgnStatus: { state: 'ok', message: g.errors.length ? g.errors.join(' · ') : undefined },
    };
  }

  /** Drops queued GMGN calls for a check that no longer needs them. */
  cancelGmgn(tag: string): void {
    this.gmgn.client.cancel(tag);
  }

  clearCache(): void {
    this.cache.clear();
    this.gmgnCache.clear();
  }

  private async load(mint: string): Promise<TokenRisk> {
    const merged: TokenRisk = { mint, sources: [], flags: [], errors: [] };
    const active = this.providers.filter((p) => p.enabled());
    const results = await Promise.allSettled(active.map((p) => p.fetch(mint)));
    results.forEach((res, i) => {
      const name = active[i].name;
      if (res.status === 'rejected') {
        merged.errors.push(`${name}: ${res.reason?.message ?? res.reason}`);
        return;
      }
      merged.sources.push(name);
      const { flags, ...rest } = res.value;
      for (const [k, v] of Object.entries(rest)) {
        // First provider to report a value wins, except percentages where the higher (riskier) wins.
        const cur = (merged as any)[k];
        if (v === undefined) continue;
        if (cur === undefined || (typeof v === 'number' && typeof cur === 'number' && k.endsWith('Pct') && v > cur)) {
          (merged as any)[k] = v;
        }
      }
      merged.flags.push(...(flags ?? []));
    });
    return merged;
  }
}
