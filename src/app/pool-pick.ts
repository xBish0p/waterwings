/**
 * Picking among a token's pools: fee yield per day (what each SOL of liquidity earns at today's volume
 * and fee) with thin and dead pools flagged instead of ranked. Display only: it picks which pool the
 * check runs on first, never the call. Pure, so it can be tested.
 */

/** Every threshold in one place. A first guess (10 Nov): not tuned to outcomes. */
export const POOL_PICK = {
  /** Under this TVL your own deposit moves the price and arbs take the difference: thin. */
  minTvlUsd: 5000,
  /** Under this 24h volume there's hardly any fee to earn: thin. */
  minVolume24hUsd: 5000,
  /** An alternative counts as "deeper and steadier" at this many times the best pool's TVL. */
  deeperTvlTimes: 2,
} as const;

export interface PoolChoice {
  address: string;
  tvl: number;
  volume24h: number;
  baseFeePct?: number;
  dynamicFeePct?: number;
}

export interface RankedPool<T extends PoolChoice = PoolChoice> {
  pool: T;
  /** 24h volume × the fee now ÷ TVL, % a day (undefined for a pool with no TVL). */
  yieldPctDay?: number;
  status: 'ok' | 'thin' | 'dead';
  badge?: 'best' | 'deeper';
  /** One line on why it's marked or flagged. */
  note?: string;
}

/** Fee yield % a day: what each dollar of liquidity earned in fees over the last 24h at today's fee. */
export function feeYieldPctDay(p: PoolChoice): number | undefined {
  const fee = p.dynamicFeePct ?? p.baseFeePct;
  if (!(p.tvl > 0) || fee === undefined) return undefined;
  return (p.volume24h * fee) / p.tvl;
}

/** The pools ranked: usable ones by fee yield (best first), then thin, then dead. */
export function rankPools<T extends PoolChoice>(pools: readonly T[]): RankedPool<T>[] {
  const ranked: RankedPool<T>[] = pools.map((pool) => {
    const y = feeYieldPctDay(pool);
    if (!(pool.tvl > 0)) return { pool, status: 'dead' as const, note: 'no liquidity' };
    if (pool.tvl < POOL_PICK.minTvlUsd || pool.volume24h < POOL_PICK.minVolume24hUsd)
      return { pool, yieldPctDay: y, status: 'thin' as const, note: pool.tvl < POOL_PICK.minTvlUsd ? 'thin: your deposit would move the price' : 'thin: hardly any volume' };
    return { pool, yieldPctDay: y, status: 'ok' as const };
  });
  const order = { ok: 0, thin: 1, dead: 2 };
  ranked.sort((a, b) => order[a.status] - order[b.status] || (b.yieldPctDay ?? -1) - (a.yieldPctDay ?? -1) || b.pool.tvl - a.pool.tvl);
  const ok = ranked.filter((r) => r.status === 'ok');
  const best = ok[0];
  if (best) {
    best.badge = 'best';
    best.note = ok.length > 1 ? 'most fees per SOL among pools with real depth' : 'the only pool with real depth';
    const deeper = ok.slice(1).filter((r) => r.pool.tvl >= best.pool.tvl * POOL_PICK.deeperTvlTimes).sort((a, b) => b.pool.tvl - a.pool.tvl)[0];
    if (deeper) {
      deeper.badge = 'deeper';
      deeper.note = `deeper and steadier: ${(deeper.pool.tvl / best.pool.tvl).toFixed(0)}× the liquidity, less fee per SOL`;
    }
  }
  return ranked;
}
