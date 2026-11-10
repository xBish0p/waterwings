/**
 * Known LPs: who else is LPing a pool you check, and whether they have a winning record. Display and
 * log only; no call, verdict or alert uses it. Pure, so the scoring can be tested.
 *
 * Wallets are judged on pools picked, not positions: a rebalancing setup (HawkFi and the like) opens a
 * new position at every rebalance, so position counts make a person running automation look like a
 * bot. Meteora's position total is also all-time, not 30 days, so it isn't used at all.
 */

/** Every threshold in one place. Picked before looking at outcomes (a guess, not tuned). */
export const LP_RULES = {
  /**
   * Known winner: at least this many pools in its last 50 and this much up overall (net SOL, fees in, 30 days).
   * 4 SOL was the top 18% of 295 scored wallets in five checked pools (10 Nov), fixed so it doesn't drift as
   * more wallets are scored. No win-share rule: net SOL over 5+ pools already says it made money.
   */
  winPools: 5,
  winNetSol: 4,
  /** Pools picked a day (30-day average): active from here… */
  activePoolsPerDay: 5,
  /** …and a high-frequency scalper from here (shown apart, not counted as a known winner). */
  scalperPoolsPerDay: 20,
} as const;

/** An LP wallet's last 30 days on Meteora DLMM, from one /portfolio read. */
export interface LpScore {
  /** Pools on the first page (its 50 most recent), the ones win share and net are taken from. */
  pools: number;
  /** Pools it LPed in over the 30 days (all pages). */
  poolsMonth: number;
  /** Share of those `pools` it made money in, %. */
  winPct: number;
  /** Net result over those `pools`, SOL (fees in). */
  netSol: number;
  /** Pools picked a day over the 30 days. */
  poolsPerDay: number;
  /** When it was scored, epoch ms. */
  at: number;
}

const num = (v: unknown): number => {
  const n = typeof v === 'number' ? v : parseFloat(String(v ?? ''));
  return Number.isFinite(n) ? n : 0;
};

/** A score from Meteora's /portfolio answer (30 days). */
export function scoreFromPortfolio(r: { pools?: unknown[]; totalCount?: unknown }, days: number, at: number): LpScore {
  const pools = (r.pools ?? []) as { pnlSol?: unknown }[];
  const won = pools.filter((p) => num(p.pnlSol) > 0).length;
  const poolsMonth = Math.max(pools.length, num(r.totalCount));
  return {
    pools: pools.length,
    poolsMonth,
    winPct: pools.length ? (100 * won) / pools.length : 0,
    netSol: pools.reduce((s, p) => s + num(p.pnlSol), 0),
    poolsPerDay: poolsMonth / days,
    at,
  };
}

/** Dozens of pools a day: a high-frequency scalper. */
export function isScalper(s: LpScore): boolean {
  return s.poolsPerDay >= LP_RULES.scalperPoolsPerDay;
}

/** Up enough over enough pools (scalpers are kept apart by `lpKind`). */
export function isWinning(s: LpScore): boolean {
  return s.pools >= LP_RULES.winPools && s.netSol >= LP_RULES.winNetSol;
}

/** How an LP shows in flow counts: a known winner, a scalper (kept apart), or anyone else. */
export type LpKind = 'known' | 'scalper' | 'other';

/** Your list wins; then scalpers are kept apart; then a winning record. Automation doesn't matter here. */
export function lpKind(s: LpScore | undefined, listed: boolean): LpKind {
  if (listed) return 'known';
  if (s && isScalper(s)) return 'scalper';
  return s && isWinning(s) ? 'known' : 'other';
}

export interface LpSummary {
  /** Distinct owners with an open position in the pool (yours left out). */
  owners: number;
  /** Owners with a score so far. */
  scored: number;
  /** Known winners: on your list, or scored with a winning record (scalpers aside). */
  known: number;
  /** Of those, how many are on your own list. */
  yours: number;
  /** Of the known winners, how many run through a vault or program (automation). */
  knownAutomated: number;
  /** Owners that are a program account (a vault: HawkFi and the like), scored or not. */
  automated: number;
  /** Scored owners picking dozens of pools a day. */
  scalpers: number;
  /** Owners still waiting to be scored. */
  pending: number;
}

export function summarize(
  owners: readonly string[],
  scores: ReadonlyMap<string, LpScore>,
  listed: ReadonlySet<string>,
  mine: ReadonlySet<string>,
  automated: ReadonlySet<string>,
): LpSummary {
  const others = [...new Set(owners)].filter((o) => !mine.has(o));
  const sum: LpSummary = { owners: others.length, scored: 0, known: 0, yours: 0, knownAutomated: 0, automated: 0, scalpers: 0, pending: 0 };
  for (const o of others) {
    const s = scores.get(o);
    if (s) sum.scored++;
    if (automated.has(o)) sum.automated++;
    const k = lpKind(s, listed.has(o));
    if (k === 'scalper') sum.scalpers++;
    if (k === 'known') {
      sum.known++;
      if (listed.has(o)) sum.yours++;
      if (automated.has(o)) sum.knownAutomated++;
    }
  }
  sum.pending = sum.owners - sum.scored;
  return sum;
}

/** The Pool check's line. */
export function lpLine(s: LpSummary): string {
  if (!s.owners) return 'No other LPs in this pool right now';
  const notes = [s.yours ? `${s.yours} on your list` : '', s.knownAutomated ? `${s.knownAutomated} automated` : ''].filter(Boolean).join(', ');
  const known = s.known ? `${s.known} known winner${s.known === 1 ? '' : 's'}${notes ? ` (${notes})` : ''}` : 'no known winners';
  const auto = s.automated ? ` · ${s.automated} automated` : '';
  const scalpers = s.scalpers ? ` · ${s.scalpers} scalper${s.scalpers === 1 ? '' : 's'}` : '';
  const scoring = s.pending ? ` · ${s.scored} of ${s.owners} scored` : '';
  return `LPs here: ${s.owners} · ${known}${auto}${scalpers}${scoring}`;
}
