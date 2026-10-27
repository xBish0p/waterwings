import { TokenRisk } from './models';

/**
 * Rug risk ("too good to be true"): how easily the liquidity can be pulled out from under you.
 * Shown and logged only; it never changes a call (some pools are worth a knowing gamble).
 *
 * The level rests on the share of the main pool's LP that isn't locked or burned (RugCheck).
 * On 30 recent Ting tokens, all 7 with unlocked LP were dead within two days (BOGGO was a
 * liquidity pull), against 3 of 23 with fully locked LP. Small sample; the cut-offs are not tuned.
 */
export type RugLevel = 'Low' | 'Elevated' | 'High' | 'Unknown';

export interface RugRisk {
  level: RugLevel;
  /** Share of the main pool's LP that could be pulled, %. */
  unlockedPct?: number;
  reasons: string[];
}

/** Unlocked LP from this share up is High; any unlocked share above a rounding margin is Elevated. */
export const RUG_HIGH_UNLOCKED_PCT = 30;
export const RUG_ELEVATED_UNLOCKED_PCT = 1;

export function rugRisk(r: TokenRisk | undefined, linkedPct?: number): RugRisk {
  if (!r) return { level: 'Unknown', reasons: [] };
  const reasons: string[] = [];
  const unlocked = r.lpLockedPct === undefined ? undefined : Math.max(0, 100 - r.lpLockedPct);
  let level: RugLevel = unlocked === undefined ? 'Unknown' : unlocked >= RUG_HIGH_UNLOCKED_PCT ? 'High' : unlocked >= RUG_ELEVATED_UNLOCKED_PCT ? 'Elevated' : 'Low';
  if (unlocked === undefined) reasons.push('LP lock unknown (RugCheck had no figure)');
  else if (unlocked >= RUG_ELEVATED_UNLOCKED_PCT) reasons.push(`${Math.round(unlocked)}% of the main pool's LP isn't locked or burned: it can be pulled`);
  else reasons.push("the main pool's LP is locked or burned");
  // Flags about the LP being unlocked or pulled (not generic "low liquidity").
  const pullFlag = (f: string) => /lp.{0,20}unlock|unlocked lp|liquidity (removed|pulled|withdrawn)|lp provider/i.test(f);
  if (r.flags.some(pullFlag)) {
    reasons.push(...r.flags.filter(pullFlag));
    if (level === 'Low') level = 'Elevated';
  }
  if (r.mintAuthorityActive) reasons.push('mint authority still active (more tokens can be minted)');
  if (r.freezeAuthorityActive) reasons.push('freeze authority still active');
  if (linkedPct !== undefined && linkedPct >= 10) reasons.push(`linked top holders hold ${Math.round(linkedPct)}% between them`);
  return { level, unlockedPct: unlocked, reasons };
}

/**
 * A pool worth a knowing gamble needs a high fee: under 3% is too low, 3-5% good, 10% amazing.
 * Some rug pools launch at 1% as part of the trap.
 */
export interface FeeTier {
  label: 'too low' | 'good' | 'amazing';
  pct: number;
}

export function feeTier(baseFeePct: number | undefined): FeeTier | undefined {
  if (baseFeePct === undefined || !(baseFeePct > 0)) return undefined;
  return { pct: baseFeePct, label: baseFeePct >= 10 ? 'amazing' : baseFeePct >= 3 ? 'good' : 'too low' };
}

/** Whether to show the gamble view (fee tier, rug traits): rug risk Elevated or High, or a pool under a day old. */
export function gambleView(rug: RugRisk, poolAgeH: number | undefined): boolean {
  return rug.level === 'High' || rug.level === 'Elevated' || (poolAgeH !== undefined && poolAgeH < 24);
}
