/**
 * Pool sanity on every Pool check: is there real SOL on the other side, and is the pool's price in
 * line with the market? A pool with ~0 SOL, or priced away from the market, gets drained by arb
 * bots the moment you add liquidity. Shown and logged; it doesn't change a call.
 */

/** Below this much SOL in the pool there's effectively no SOL side. */
export const LOW_SOL_SIDE = 0.5;
/** Price gaps vs the market: within 5% is fine; past 15% is a strong arb target. */
export const GAP_WARN_PCT = 5;
export const GAP_BAD_PCT = 15;

export interface PoolSanity {
  /** SOL held by the pool (its SOL side), and its TVL in USD. */
  solSide?: number;
  tvlUsd?: number;
  /** Pool price vs the market price, % (positive = the pool prices the token higher). */
  gapPct?: number;
  /** Where the market price came from. */
  marketSource?: 'Jupiter' | 'GeckoTerminal';
  /** 'ok' within 5%, 'warn' 5-15%, 'bad' past 15% or no SOL side. */
  level: 'ok' | 'warn' | 'bad' | 'unknown';
  notes: string[];
}

export function poolSanity(i: { solSide?: number; tvlUsd?: number; poolPriceSol?: number; marketPriceUsd?: number; solUsd: number; marketSource?: 'Jupiter' | 'GeckoTerminal' }): PoolSanity {
  const notes: string[] = [];
  let level: PoolSanity['level'] = 'unknown';
  const gapPct = i.poolPriceSol && i.marketPriceUsd && i.solUsd > 0 ? ((i.poolPriceSol * i.solUsd) / i.marketPriceUsd - 1) * 100 : undefined;
  if (gapPct !== undefined) {
    const a = Math.abs(gapPct);
    level = a <= GAP_WARN_PCT ? 'ok' : a <= GAP_BAD_PCT ? 'warn' : 'bad';
    if (a > GAP_WARN_PCT) notes.push(`pool price ${Math.round(a)}% ${gapPct > 0 ? 'above' : 'below'} the market: arb bots will ${gapPct > 0 ? 'sell into' : 'buy out of'} it`);
  }
  if (i.solSide !== undefined && i.solSide < LOW_SOL_SIDE) {
    level = 'bad';
    notes.unshift(`only ${i.solSide.toFixed(2)} SOL in the pool: no real SOL side, your SOL gets arbed`);
  } else if (i.solSide !== undefined && level === 'unknown') level = 'ok';
  return { solSide: i.solSide, tvlUsd: i.tvlUsd, gapPct, marketSource: i.marketSource, level, notes };
}
