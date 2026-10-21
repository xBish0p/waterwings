import { Injectable, inject } from '@angular/core';
import { VolumePace } from './models';
import { SettingsService } from './settings.service';
import { getJson } from './http';
import { ESTABLISHED_WINDOWS, TierWindows } from './tier';

interface Candle {
  /** Candle open time, epoch seconds. */
  t: number;
  volume: number;
  /** Close price in USD, when the source gives one. */
  close?: number;
  high?: number;
  low?: number;
}

interface Series {
  source: string;
  resolutionSec: number;
  candles: Candle[];
}

/** How far back the baseline pace looks. */
const BASELINE_MIN = 30;
/** How much history to fetch: 6 hours, for the recovery outlook's price action. */
const HISTORY_MIN = 360;

/**
 * Short-interval volume candles. Picks the finest source available:
 * Solana Tracker 15s candles (API key, per token across its pools), then GeckoTerminal 1m candles
 * (free, per pool, about 30 calls a minute), then Meteora 5m candles (free, per pool).
 */
@Injectable({ providedIn: 'root' })
export class CandlesService {
  private readonly settings = inject(SettingsService);

  async pace(pool: string, tokenMint: string | undefined, nowMs: number): Promise<VolumePace | undefined> {
    const now = Math.floor(nowMs / 1000);
    const from = now - HISTORY_MIN * 60;
    const attempts: (() => Promise<Series>)[] = [];
    const key = this.settings.keys().solanaTracker;
    if (key && tokenMint) attempts.push(() => solanaTracker(tokenMint, key, from, now));
    attempts.push(() => geckoTerminal(pool), () => meteora(pool, from, now));
    for (const attempt of attempts) {
      try {
        const series = await attempt();
        const pace = toPace(series, now);
        if (pace) return pace;
      } catch {
        // Try the next source.
      }
    }
    return undefined;
  }

  private readonly longCache = new Map<string, { at: number; value: Promise<LongHistory | undefined> }>();

  /**
   * Hourly candles since launch for a token, from its biggest pool on any DEX (GeckoTerminal), so
   * the ATH covers trading before the Meteora pool existed. Cached for 15 minutes per token.
   */
  longHistory(mint: string, pool?: string): Promise<LongHistory | undefined> {
    const hit = this.longCache.get(mint);
    if (hit && Date.now() - hit.at < 15 * 60_000) return hit.value;
    const gecko = async (): Promise<LongHistory | undefined> => {
      const pools = await getJson<any>(`https://api.geckoterminal.com/api/v2/networks/solana/tokens/${mint}/pools?page=1`);
      const top = (pools.data ?? []).sort((a: any, b: any) => Number(b.attributes?.reserve_in_usd ?? 0) - Number(a.attributes?.reserve_in_usd ?? 0))[0];
      if (!top) return undefined;
      const res = await getJson<any>(`https://api.geckoterminal.com/api/v2/networks/solana/pools/${top.attributes.address}/ohlcv/hour?aggregate=1&limit=1000&currency=usd&token=${mint}`);
      const list: number[][] = res.data?.attributes?.ohlcv_list ?? [];
      const hourly = list
        .map(([t, , h, l, c]) => ({ t, high: h, low: l, close: c }))
        .filter((c) => c.high > 0 && c.low > 0 && c.close > 0)
        .sort((a, b) => a.t - b.t);
      return hourly.length >= 3 ? { hourly, poolName: String(top.attributes.name ?? ''), sinceLaunch: true } : undefined;
    };
    // Fallback: the Meteora pool's own hourly candles (up to 2 days, only since the pool opened).
    const meteoraPool = async (): Promise<LongHistory | undefined> => {
      if (!pool) return undefined;
      const now = Math.floor(Date.now() / 1000);
      const res = await getJson<any>(`https://dlmm.datapi.meteora.ag/pools/${pool}/ohlcv?timeframe=1h&start_time=${now - 2 * 86400}&end_time=${now}`);
      const hourly = (res.data ?? [])
        .map((c: any) => ({ t: Number(c.timestamp), high: Number(c.high), low: Number(c.low), close: Number(c.close) }))
        .filter((c: { high: number; low: number; close: number }) => c.high > 0 && c.low > 0 && c.close > 0);
      return hourly.length >= 3 ? { hourly, poolName: 'Meteora pool', sinceLaunch: false } : undefined;
    };
    const value = gecko()
      .catch(() => undefined)
      .then((r) => r ?? meteoraPool().catch(() => undefined));
    this.longCache.set(mint, { at: Date.now(), value });
    // Don't keep a failure for 15 minutes: try again on the next check.
    value.then((r) => r || this.longCache.delete(mint));
    return value;
  }

  private readonly longPaceCache = new Map<string, { at: number; value: Promise<VolumePace | undefined> }>();

  /**
   * Pace for established tokens: about 13 hours of 5-minute candles (GeckoTerminal, else two Meteora
   * 6h windows), judged on 1h vs the 6h before and 3h / 12h trends. Cached for a minute.
   */
  /**
   * For a new pool of an older token: price history from the token's biggest pool on any DEX
   * (GeckoTerminal), since price action belongs to the token. Volumes are scaled by this pool's TVL
   * against that pool's reserves, as a rough guide to this pool's share of trading (fees).
   */
  async tokenMainPace(mint: string, thisPoolTvlUsd: number | undefined, nowMs: number, established: boolean): Promise<VolumePace | undefined> {
    const pools = await getJson<any>(`https://api.geckoterminal.com/api/v2/networks/solana/tokens/${mint}/pools?page=1`);
    const top = (pools.data ?? []).sort((a: any, b: any) => Number(b.attributes?.reserve_in_usd ?? 0) - Number(a.attributes?.reserve_in_usd ?? 0))[0];
    if (!top) return undefined;
    const addr = String(top.attributes.address);
    const base = established ? await this.establishedPace(addr, nowMs) : await this.pace(addr, mint, nowMs);
    if (!base) return undefined;
    const reserve = Number(top.attributes.reserve_in_usd) || 0;
    const scale = thisPoolTvlUsd && reserve > 0 ? Math.min(1, thisPoolTvlUsd / (reserve + thisPoolTvlUsd)) : 1;
    return {
      ...base,
      source: `${base.source.replace(/\(pool\)/, '')} from the token's main pool (${top.attributes.name}); this pool is new, volume scaled to its size`,
      recentPerMin: base.recentPerMin * scale,
      basePerMin: base.basePerMin * scale,
      spark: base.spark.map((v) => v * scale),
      candles: base.candles.map((c) => ({ ...c, volume: c.volume * scale })),
      borrowedFrom: String(top.attributes.name),
    };
  }

  establishedPace(pool: string, nowMs: number): Promise<VolumePace | undefined> {
    const hit = this.longPaceCache.get(pool);
    if (hit && nowMs - hit.at < 60_000) return hit.value;
    const now = Math.floor(nowMs / 1000);
    const value = (async () => {
      const attempts: (() => Promise<Series>)[] = [
        async () => {
          const res = await getJson<any>(`https://api.geckoterminal.com/api/v2/networks/solana/pools/${pool}/ohlcv/minute?aggregate=5&limit=160&currency=usd`);
          const list: number[][] = res.data?.attributes?.ohlcv_list ?? [];
          return { source: 'GeckoTerminal 5m (pool)', resolutionSec: 300, candles: list.map(([t, , h, l, c, v]) => ({ t, volume: v || 0, close: c || undefined, high: h || undefined, low: l || undefined })) };
        },
        async () => {
          const [a, b] = await Promise.all([meteora(pool, now - 6 * 3600, now), meteora(pool, now - 13 * 3600, now - 6 * 3600)]);
          const seen = new Set<number>();
          const candles = [...b.candles, ...a.candles].filter((c) => !seen.has(c.t) && seen.add(c.t));
          return { source: 'Meteora 5m (pool)', resolutionSec: 300, candles };
        },
      ];
      for (const attempt of attempts) {
        try {
          const pace = toPace(await attempt(), now, ESTABLISHED_WINDOWS);
          if (pace && pace.candles.length >= 24) return pace;
        } catch {
          // Try the next source.
        }
      }
      return undefined;
    })();
    this.longPaceCache.set(pool, { at: nowMs, value });
    return value;
  }

  private readonly quickCache = new Map<string, { at: number; value: Promise<VolumePace | undefined> }>();

  /**
   * Cheap volume-only refresh for the fast check: the last ~45 one-minute candles from
   * GeckoTerminal (Meteora 5m candles if that fails), cached for 10 seconds per pool.
   */
  quickPace(pool: string, nowMs: number): Promise<VolumePace | undefined> {
    const hit = this.quickCache.get(pool);
    if (hit && nowMs - hit.at < 10_000) return hit.value;
    const now = Math.floor(nowMs / 1000);
    const value = (async () => {
      for (const attempt of [() => geckoTerminal(pool, 45), () => meteora(pool, now - 3600, now)]) {
        try {
          const pace = toPace(await attempt(), now);
          if (pace) return pace;
        } catch {
          // Try the next source.
        }
      }
      return undefined;
    })();
    this.quickCache.set(pool, { at: nowMs, value });
    return value;
  }
}

async function solanaTracker(mint: string, key: string, from: number, to: number): Promise<Series> {
  const url = `https://data.solanatracker.io/chart/${mint}?type=15s&time_from=${from}&time_to=${to}&currency=usd`;
  const res = await getJson<any>(url, { 'x-api-key': key });
  return {
    source: 'Solana Tracker 15s (token, all pools)',
    resolutionSec: 15,
    candles: (res.oclhv ?? []).map((c: any) => ({ t: Number(c.time), volume: Number(c.volume) || 0, close: Number(c.close) || undefined, high: Number(c.high) || undefined, low: Number(c.low) || undefined })),
  };
}

async function geckoTerminal(pool: string, limit = HISTORY_MIN): Promise<Series> {
  const url = `https://api.geckoterminal.com/api/v2/networks/solana/pools/${pool}/ohlcv/minute?aggregate=1&limit=${limit}&currency=usd`;
  const res = await getJson<any>(url);
  const list: number[][] = res.data?.attributes?.ohlcv_list ?? [];
  return {
    source: 'GeckoTerminal 1m (pool)',
    resolutionSec: 60,
    candles: list.map(([t, , h, l, c, v]) => ({ t, volume: v || 0, close: c || undefined, high: h || undefined, low: l || undefined })),
  };
}

async function meteora(pool: string, from: number, to: number): Promise<Series> {
  const url = `https://dlmm.datapi.meteora.ag/pools/${pool}/ohlcv?timeframe=5m&start_time=${from}&end_time=${to}`;
  const res = await getJson<any>(url);
  return {
    source: 'Meteora 5m (pool)',
    resolutionSec: 300,
    candles: (res.data ?? []).map((c: any) => ({ t: Number(c.timestamp), volume: Number(c.volume) || 0, close: Number(c.close) || undefined, high: Number(c.high) || undefined, low: Number(c.low) || undefined })),
  };
}

/**
 * Recent pace vs baseline pace, in USD per minute, from completed candles only. Sources may omit
 * empty intervals, so volumes are summed over time spans rather than averaged per candle.
 */
export function toPace(s: Series, now: number, w?: TierWindows): VolumePace | undefined {
  const done = s.candles.filter((c) => c.t + s.resolutionSec <= now).sort((a, b) => a.t - b.t);
  if (!done.length) return undefined;
  // Recent window: one minute at 15s resolution, two candles otherwise (established: 1 hour).
  const recentSec = w ? Math.max(w.volumeRecentMin * 60, s.resolutionSec) : Math.max(60, s.resolutionSec * 2);
  const baseMin = w ? w.volumeBaseMin : BASELINE_MIN;
  const historyMin = w ? Math.max(HISTORY_MIN, w.trendLongMin + 60) : HISTORY_MIN;
  const end = done[done.length - 1].t + s.resolutionSec;
  const recentStart = end - recentSec;
  const baseStart = recentStart - baseMin * 60;
  const sum = (a: number, b: number) =>
    done.filter((c) => c.t >= a && c.t < b).reduce((acc, c) => acc + c.volume, 0);
  const recent = sum(recentStart, end);
  const base = sum(baseStart, recentStart);
  // Trim the sparkline to the last 30 candles.
  const spark: number[] = [];
  for (let t = end - 30 * s.resolutionSec; t < end; t += s.resolutionSec) {
    spark.push(done.find((c) => c.t === t)?.volume ?? 0);
  }
  return {
    source: s.source,
    resolutionSec: s.resolutionSec,
    recentMinutes: recentSec / 60,
    recentPerMin: recent / (recentSec / 60),
    basePerMin: base / baseMin,
    baseMinutes: baseMin,
    staleSec: now - end,
    spark,
    candles: done.filter((c) => c.t >= end - historyMin * 60),
    windows: w,
  };
}

export interface LongHistory {
  /** Hourly candles in USD, oldest first. */
  hourly: { t: number; high: number; low: number; close: number }[];
  poolName: string;
  /** True when it covers the token since launch; false for the Meteora pool's own (shorter) history. */
  sinceLaunch: boolean;
}
