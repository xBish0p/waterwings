import { Injectable, inject } from '@angular/core';
import { SettingsService } from './settings.service';
import { PoolHolding, PoolStats, TrackedWallet, WINDOW_MINUTES, Window } from './models';
import { getJson } from './http';
import { recordCall } from './usage';
import { PoolSummary } from './poolcheck';
import { PoolPosition, optNum, poolPosition } from './cards';

const DLMM = 'https://dlmm.datapi.meteora.ag';

const num = (v: unknown): number => {
  const n = typeof v === 'number' ? v : parseFloat(String(v ?? ''));
  return Number.isFinite(n) ? n : 0;
};

const windows = (o: any): Record<Window, number> =>
  Object.fromEntries(Object.keys(WINDOW_MINUTES).map((w) => [w, num(o?.[w])])) as Record<Window, number>;

/** Read-only access to Meteora's public DLMM data API. */
@Injectable({ providedIn: 'root' })
export class MeteoraService {
  private readonly settings = inject(SettingsService);

  /** All pools with open DLMM positions owned by `owner` (default: the wallet's own address). */
  async openHoldings(wallet: TrackedWallet, owner = wallet.address): Promise<PoolHolding[]> {
    const holdings: PoolHolding[] = [];
    for (let page = 1; page <= 20; page++) {
      const url = `${DLMM}/portfolio/open?user=${owner}&page=${page}&page_size=50`;
      const res = await getJson<any>(url);
      for (const p of res.pools ?? []) {
        holdings.push({
          wallet,
          poolAddress: p.poolAddress,
          tokenX: p.tokenX,
          tokenY: p.tokenY,
          tokenXMint: p.tokenXMint,
          tokenYMint: p.tokenYMint,
          binStep: num(p.binStep),
          balancesUsd: num(p.balances),
          unclaimedFeesUsd: num(p.unclaimedFees),
          totalDepositUsd: num(p.totalDeposit),
          pnlUsd: num(p.pnl),
          pnlPct: num(p.pnlPctChange),
          pnlSol: optNum(p.pnlSol),
          balancesSol: optNum(p.balancesSol),
          pnlSolPct: optNum(p.pnlSolPctChange),
          feePerTvl24h: num(p.feePerTvl24h),
          positions: p.listPositions ?? [],
          positionsOutOfRange: p.positionsOutOfRange ?? [],
          pnlReliable: true,
        });
      }
      if (!res.hasNext) break;
    }
    return holdings;
  }

  private readonly poolPnlCache = new Map<string, { at: number; value: Promise<any> }>();
  /**
   * Your positions in one pool, open and closed (newest 100), as Meteora sends them: one read shared by
   * the card split, the HawkFi run reader and the closed-history refresh (in flight or under a minute
   * old). `maxAgeMs` asks for a newer one (e.g. just after a rebalance).
   */
  poolPnl(pool: string, owner: string, maxAgeMs = 60_000): Promise<any> {
    const key = `${owner}:${pool}`;
    const hit = this.poolPnlCache.get(key);
    if (hit && Date.now() - hit.at < maxAgeMs) {
      recordCall(`${DLMM}/positions/${pool}/pnl`, 'cached');
      return hit.value;
    }
    const value = getJson<any>(`${DLMM}/positions/${pool}/pnl?user=${owner}&page=1&page_size=100`);
    this.poolPnlCache.set(key, { at: Date.now(), value });
    value.catch(() => this.poolPnlCache.delete(key));
    return value;
  }
  /** The same list, as cards.ts reads it. */
  poolPositions(pool: string, owner: string): Promise<PoolPosition[]> {
    return this.poolPnl(pool, owner).then((r) => (r.positions ?? []).map(poolPosition));
  }

  private readonly openedCache = new Map<string, Promise<{ openedAt?: number; pool?: string }>>();
  private readonly historyCache = new Map<string, { at: number; value: Promise<any> }>();

  /**
   * A position's event history (oldest first), shared by the open time, the last change and the HawkFi
   * run's deposits; kept a minute (in flight counts). `maxAgeMs` 0 asks for a new read.
   */
  history(position: string, maxAgeMs = 60_000): Promise<any> {
    const hit = this.historyCache.get(position);
    if (hit && Date.now() - hit.at < maxAgeMs) {
      recordCall(`${DLMM}/positions/${position}/historical`, 'cached');
      return hit.value;
    }
    const value = getJson<any>(`${DLMM}/positions/${position}/historical?order_direction=asc`);
    this.historyCache.set(position, { at: Date.now(), value });
    value.catch(() => this.historyCache.delete(position));
    return value;
  }

  /** Latest add/remove (a HawkFi reshape or rebalance) on a position, epoch ms. Cached for a minute. */
  lastLiquidityChange(position: string): Promise<number | undefined> {
    return this.history(position)
      .then((r) => {
        const ts = (r.events ?? []).filter((e: any) => e.eventType === 'add' || e.eventType === 'remove').map((e: any) => Number(e.blockTime));
        return ts.length ? Math.max(...ts) : undefined;
      })
      .catch(() => undefined);
  }

  /** When a position was opened (its first add), from Meteora's position history. Kept once found. */
  positionOpened(position: string): Promise<{ openedAt?: number; pool?: string }> {
    // An account with no history (not a position, or one Meteora hasn't indexed yet) is asked again
    // after 10 minutes rather than on every refresh; a failed request on the next ask.
    const empty = this.noHistoryAt.get(position);
    let hit = this.openedCache.get(position);
    if (hit && empty !== undefined && Date.now() - empty > 10 * 60_000) {
      this.noHistoryAt.delete(position);
      hit = undefined;
    }
    if (!hit) {
      const value: Promise<{ openedAt?: number; pool?: string }> = this.history(position).then(
        (r) => {
          const ev: any[] = r.events ?? [];
          if (!ev.length) {
            this.noHistoryAt.set(position, Date.now());
            return {};
          }
          const first = ev.reduce((a, b) => (Number(b.blockTime) < Number(a.blockTime) ? b : a));
          return { openedAt: Number(first.blockTime), pool: first.poolAddress };
        },
        () => {
          this.openedCache.delete(position);
          return {};
        },
      );
      this.openedCache.set(position, value);
      hit = value;
    }
    return hit;
  }

  /** Accounts whose history came back empty, and when. */
  private readonly noHistoryAt = new Map<string, number>();

  /**
   * Pool stats. Pools asked for in the same few milliseconds (a refresh asks for every held pool at
   * once) go in one request (`filter_by=pool_address=[a,b,...]`, up to 50); a pool missing from that
   * answer, or a failed batch, falls back to its own request.
   */
  pool(address: string): Promise<PoolStats> {
    return new Promise((ok, fail) => {
      const waiting = this.poolWaiting.get(address) ?? [];
      waiting.push({ ok, fail });
      this.poolWaiting.set(address, waiting);
      this.poolTimer ??= setTimeout(() => void this.flushPools(), 20);
    });
  }

  private readonly poolWaiting = new Map<string, { ok: (v: PoolStats) => void; fail: (e: unknown) => void }[]>();
  private poolTimer?: ReturnType<typeof setTimeout>;

  private async flushPools(): Promise<void> {
    this.poolTimer = undefined;
    const batch = new Map(this.poolWaiting);
    this.poolWaiting.clear();
    const addrs = [...batch.keys()];
    const found = new Map<string, any>();
    if (addrs.length > 1) {
      for (let i = 0; i < addrs.length; i += 50) {
        const chunk = addrs.slice(i, i + 50);
        try {
          const res = await getJson<any>(`${DLMM}/pools?page_size=${chunk.length}&filter_by=${encodeURIComponent(`pool_address=[${chunk.join(',')}]`)}`);
          for (const p of res.data ?? []) if (p?.address) found.set(p.address, p);
        } catch {
          // Each pool on its own below.
        }
      }
    }
    await Promise.all(
      addrs.map(async (a) => {
        const waiters = batch.get(a)!;
        try {
          const p = found.get(a) ?? (await getJson<any>(`${DLMM}/pools/${a}`));
          const stats = this.toStats(p);
          waiters.forEach((w) => w.ok(stats));
        } catch (e) {
          waiters.forEach((w) => w.fail(e));
        }
      }),
    );
  }

  /** Pool stats plus its tokens; undefined when the address isn't a DLMM pool. */
  async poolDetail(address: string): Promise<{ summary: PoolSummary; stats: PoolStats } | undefined> {
    let p: any;
    try {
      p = await getJson<any>(`${DLMM}/pools/${address}`);
    } catch {
      return undefined;
    }
    if (!p?.address || !p.token_x) return undefined;
    return { summary: summary(p), stats: this.toStats(p) };
  }

  /** DLMM pools for a token, largest TVL first. */
  async poolsForToken(mint: string): Promise<(PoolSummary & { tvl: number; volume24h: number })[]> {
    const res = await getJson<any>(`${DLMM}/pools?query=${mint}&page_size=20`);
    return (res.data ?? [])
      .filter((p: any) => p.token_x?.address === mint || p.token_y?.address === mint)
      .map((p: any) => ({ ...summary(p), tvl: num(p.tvl), volume24h: num(p.volume?.['24h']) }))
      .sort((a: { tvl: number }, b: { tvl: number }) => b.tvl - a.tvl);
  }

  private toStats(p: any): PoolStats {
    const listed = num(p.dynamic_fee_pct || p.pool_config?.base_fee_pct);
    const fee = effectiveFeePct(p, !!this.settings.thresholds().feeRealized);
    return {
      tvl: num(p.tvl),
      volume: windows(p.volume),
      feeTvl: windows(p.fee_tvl_ratio),
      apr: num(p.apr),
      createdAt: num(p.created_at) || undefined,
      isBlacklisted: !!p.is_blacklisted,
      lpFeePct: fee * (1 - num(p.pool_config?.protocol_fee_pct) / 100),
      listedFeePct: listed || undefined,
      realizedFeePct: realizedFeePct(p),
      baseFeePct: num(p.pool_config?.base_fee_pct),
      dynamicFeePct: num(p.dynamic_fee_pct) || undefined,
      currentPrice: num(p.current_price) || undefined,
      xAmount: Number.isFinite(Number(p.token_x_amount)) ? Number(p.token_x_amount) : undefined,
      yAmount: Number.isFinite(Number(p.token_y_amount)) ? Number(p.token_y_amount) : undefined,
    };
  }
}

function summary(p: any): PoolSummary {
  return {
    address: p.address,
    name: p.name ?? `${p.token_x?.symbol}-${p.token_y?.symbol}`,
    tokenX: p.token_x?.symbol ?? '?',
    tokenY: p.token_y?.symbol ?? '?',
    tokenXMint: p.token_x?.address ?? '',
    tokenYMint: p.token_y?.address ?? '',
    binStep: num(p.pool_config?.bin_step),
    baseFeePct: num(p.pool_config?.base_fee_pct),
    dynamicFeePct: num(p.dynamic_fee_pct) || undefined,
  };
}

/** Fee rate a pool actually earned recently: fees / volume over the last hour, else 4 hours (%), if traded enough. */
export function realizedFeePct(p: any): number | undefined {
  for (const w of ['1h', '4h']) {
    const fees = num(p?.fees?.[w]);
    const vol = num(p?.volume?.[w]);
    if (vol > 1000 && fees > 0) return (fees / vol) * 100;
  }
  return undefined;
}

/** Highest fee rate used in estimates (Meteora's maximum). */
export const MAX_FEE_PCT = 10;

/**
 * The fee rate fee estimates use, before the protocol's cut (%). Never below the base fee: a DLMM
 * swap pays the base fee plus the variable fee, and Meteora's "current fee" field often reads under
 * the base it includes. Off: the higher of the base fee and that field. On: the higher of the base
 * fee and the realised rate (fees ÷ volume), at most 10%.
 */
export function effectiveFeePct(p: any, realized: boolean): number {
  const base = num(p?.pool_config?.base_fee_pct);
  if (!realized) return Math.max(base, num(p?.dynamic_fee_pct));
  return Math.min(MAX_FEE_PCT, Math.max(base, realizedFeePct(p) ?? 0)) || num(p?.dynamic_fee_pct);
}
