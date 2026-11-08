/**
 * Known LPs: who else is LPing a pool you check, and whether they have a winning record. Display and
 * log only; no call, verdict or alert uses it. Pure, so the scoring can be tested.
 */

/** An LP wallet's last 30 days on Meteora DLMM, from one /portfolio read. */
export interface LpScore {
  /** Pools it closed positions in (up to the 50 on the first page). */
  pools: number;
  /** Share of those pools it made money in, %. */
  winPct: number;
  /** Net result over those pools, SOL (fees in). */
  netSol: number;
  /** Positions a day over the 30 days. */
  perDay: number;
  /** When it was scored, epoch ms. */
  at: number;
}

const num = (v: unknown): number => {
  const n = typeof v === 'number' ? v : parseFloat(String(v ?? ''));
  return Number.isFinite(n) ? n : 0;
};

/** A score from Meteora's /portfolio answer (30 days). */
export function scoreFromPortfolio(r: { pools?: unknown[]; totalPositions?: unknown }, days: number, at: number): LpScore {
  const pools = (r.pools ?? []) as { pnlSol?: unknown }[];
  const won = pools.filter((p) => num(p.pnlSol) > 0).length;
  return {
    pools: pools.length,
    winPct: pools.length ? (100 * won) / pools.length : 0,
    netSol: pools.reduce((s, p) => s + num(p.pnlSol), 0),
    perDay: num(r.totalPositions) / days,
    at,
  };
}

/** Dozens of positions a day: a bot or an automation (HawkFi rebalances count as positions too). */
export function isBot(s: LpScore): boolean {
  return s.perDay >= 20;
}

/** Made money in most of its pools, over enough of them to mean something. */
export function isWinning(s: LpScore): boolean {
  return s.pools >= 5 && s.winPct >= 55 && s.netSol > 0;
}

export interface LpSummary {
  /** Distinct owners with an open position in the pool (yours left out). */
  owners: number;
  /** Owners with a score so far. */
  scored: number;
  /** Known winners: on your list, or scored with a winning record. */
  known: number;
  /** Of those, how many are on your own list. */
  yours: number;
  /** Bots or automations among the scored. */
  bots: number;
  /** Of the known winners, how many are bots. */
  winningBots: number;
  /** Owners still waiting to be scored. */
  pending: number;
}

export function summarize(owners: readonly string[], scores: ReadonlyMap<string, LpScore>, listed: ReadonlySet<string>, mine: ReadonlySet<string>): LpSummary {
  const others = [...new Set(owners)].filter((o) => !mine.has(o));
  let scored = 0, known = 0, yours = 0, bots = 0, winningBots = 0;
  for (const o of others) {
    const s = scores.get(o);
    if (s) {
      scored++;
      if (isBot(s)) bots++;
    }
    const listedHere = listed.has(o);
    if (listedHere) yours++;
    if (listedHere || (s && isWinning(s))) {
      known++;
      if (s && isBot(s)) winningBots++;
    }
  }
  return { owners: others.length, scored, known, yours, bots, winningBots, pending: others.length - scored };
}

/** The Pool check's line. */
export function lpLine(s: LpSummary): string {
  if (!s.owners) return 'No other LPs in this pool right now';
  const notes = [s.yours ? `${s.yours} on your list` : '', s.winningBots ? `${s.winningBots} ${s.winningBots === 1 ? 'is a bot' : 'are bots'}` : ''].filter(Boolean).join(', ');
  const known = s.known ? `${s.known} known winner${s.known === 1 ? '' : 's'}${notes ? ` (${notes})` : ''}` : 'no known winners';
  const other = s.bots - s.winningBots;
  const bots = other ? ` · ${other} ${s.known ? 'other ' : ''}bot${other === 1 ? '' : 's'}` : '';
  const scoring = s.pending ? ` · ${s.scored} of ${s.owners} scored` : '';
  return `LPs here: ${s.owners} · ${known}${bots}${scoring}`;
}
