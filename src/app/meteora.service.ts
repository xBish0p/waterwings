import { Injectable } from '@angular/core';
import { PoolHolding, PoolStats, TrackedWallet, WINDOW_MINUTES, Window } from './models';
import { getJson } from './http';
import { PoolSummary } from './poolcheck';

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

  private readonly openedCache = new Map<string, Promise<{ openedAt?: number; pool?: string }>>();
  private readonly activityCache = new Map<string, { at: number; value: Promise<number | undefined> }>();

  /** Latest add/remove (a HawkFi reshape or rebalance) on a position, epoch ms. Cached for a minute. */
  lastLiquidityChange(position: string): Promise<number | undefined> {
    const hit = this.activityCache.get(position);
    if (hit && Date.now() - hit.at < 60_000) return hit.value;
    const value = getJson<any>(`${DLMM}/positions/${position}/historical`)
      .then((r) => {
        const ts = (r.events ?? []).filter((e: any) => e.eventType === 'add' || e.eventType === 'remove').map((e: any) => Number(e.blockTime));
        return ts.length ? Math.max(...ts) : undefined;
      })
      .catch(() => undefined);
    this.activityCache.set(position, { at: Date.now(), value });
    return value;
  }

  /** When a position was opened (its first add), from Meteora's position history. Cached. */
  positionOpened(position: string): Promise<{ openedAt?: number; pool?: string }> {
    let hit = this.openedCache.get(position);
    if (!hit) {
      hit = getJson<any>(`${DLMM}/positions/${position}/historical`)
        .then((r) => {
          const ev: any[] = r.events ?? [];
          if (!ev.length) return {};
          const first = ev.reduce((a, b) => (Number(b.blockTime) < Number(a.blockTime) ? b : a));
          return { openedAt: Number(first.blockTime), pool: first.poolAddress };
        })
        .catch(() => ({}));
      this.openedCache.set(position, hit);
      hit.then((v) => v.openedAt || this.openedCache.delete(position));
    }
    return hit;
  }

  async pool(address: string): Promise<PoolStats> {
    return this.toStats(await getJson<any>(`${DLMM}/pools/${address}`));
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
    return {
      tvl: num(p.tvl),
      volume: windows(p.volume),
      feeTvl: windows(p.fee_tvl_ratio),
      apr: num(p.apr),
      createdAt: num(p.created_at) || undefined,
      isBlacklisted: !!p.is_blacklisted,
      lpFeePct:
        num(p.dynamic_fee_pct || p.pool_config?.base_fee_pct) * (1 - num(p.pool_config?.protocol_fee_pct) / 100),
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
