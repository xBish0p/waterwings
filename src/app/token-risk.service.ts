import { Injectable, inject } from '@angular/core';
import { FlowStats, MarketStats, TokenRisk } from './models';
import { SettingsService } from './settings.service';
import { getJson } from './http';
import { GmgnClient } from './gmgn';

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
  return {
    name: 'Jupiter',
    enabled: () => true,
    async fetch(mint) {
      const rank = (await trendingList()).indexOf(mint);
      const k = key();
      const url = k
        ? `https://api.jup.ag/tokens/v2/search?query=${mint}`
        : `https://lite-api.jup.ag/tokens/v2/search?query=${mint}`;
      const list = await getJson<any[]>(url, k ? { 'x-api-key': k } : {});
      const t = list.find((x) => x.id === mint);
      if (!t) return {};
      const a = t.audit ?? {};
      return {
        symbol: t.symbol,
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

/**
 * GMGN (key required): fresh-wallet %, rat-trader and bundler volume share, smart money and KOL
 * holder counts, rug ratio, wash trading and 1h trending rank. Silent without a key.
 */
function gmgn(key: () => string): RiskProvider {
  const client = new GmgnClient(key);
  return {
    name: 'GMGN',
    enabled: () => !!key(),
    async fetch(mint) {
      const g = await client.token(mint);
      const flags: string[] = [];
      if (g.washTrading) flags.push('GMGN detects wash trading.');
      return {
        gmgn: g,
        topHoldersPct: g.top10Pct,
        insidersPct: g.insiderHoldPct,
        flags,
      };
    },
  };
}

/** Solana Tracker: bundler, sniper and insider share of supply. Needs an API key. */
function solanaTracker(key: () => string): RiskProvider {
  return {
    name: 'Solana Tracker',
    enabled: () => !!key(),
    async fetch(mint) {
      const headers = { 'x-api-key': key() };
      const [token, bundlers] = await Promise.allSettled([
        getJson<any>(`https://data.solanatracker.io/tokens/${mint}`, headers),
        getJson<any>(`https://data.solanatracker.io/tokens/${mint}/bundlers`, headers),
      ]);
      const risk = token.status === 'fulfilled' ? token.value.risk ?? {} : {};
      return {
        bundlersPct: bundlers.status === 'fulfilled' ? num(bundlers.value.percentage) : undefined,
        snipersPct: num(risk.snipers?.totalPercentage),
        insidersPct: num(risk.insiders?.totalPercentage),
        devPct: num(risk.dev?.percentage),
        flags: risk.rugged ? ['Solana Tracker marks this token as rugged.'] : [],
      };
    },
  };
}

@Injectable({ providedIn: 'root' })
export class TokenRiskService {
  private readonly settings = inject(SettingsService);
  private readonly cache = new Map<string, Promise<TokenRisk>>();

  private readonly providers: RiskProvider[] = [
    rugcheck,
    jupiter(() => this.settings.keys().jupiter),
    solanaTracker(() => this.settings.keys().solanaTracker),
    gmgn(() => this.settings.keys().gmgn),
  ];

  shouldCheck(mint: string): boolean {
    return !SKIP.has(mint);
  }

  /** Merged risk for a mint. Cached per page load so shared tokens are fetched once. */
  get(mint: string): Promise<TokenRisk> {
    let p = this.cache.get(mint);
    if (!p) {
      p = this.load(mint);
      this.cache.set(mint, p);
    }
    return p;
  }

  clearCache(): void {
    this.cache.clear();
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
