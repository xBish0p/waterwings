/**
 * One card per position: a pool you hold two positions in shows two cards. Manual positions are their
 * own card; a HawkFi position is a chain of rebalances (each closes one position and opens the next
 * within seconds), and two chains in one pool stay apart. Pure, so it can be tested.
 */
import { PoolHolding } from './models';
import { REBALANCE_GAP_S } from './personal';

/** A position as Meteora's /positions/{pool}/pnl lists it (seconds; SOL and USD at the time). */
export interface PoolPosition {
  address: string;
  created: number;
  closed?: number;
  depositSol: number;
  withdrawSol: number;
  depositUsd: number;
  withdrawUsd: number;
  pnlUsd: number;
  pnlPct: number;
  pnlSol?: number;
  pnlSolPct?: number;
}

/** A number Meteora may leave out: undefined then, not 0. */
export const optNum = (v: unknown): number | undefined => (v === undefined || v === null || v === '' ? undefined : Number.isFinite(Number(v)) ? Number(v) : undefined);

/**
 * A manual position's PnL for the card: Meteora's own SOL figures when it sent them (as its app shows),
 * else its USD PnL in SOL at today's price (which mixes in SOL's own move since the deposit).
 */
export function manualPnl(h: { pnlUsd: number; pnlPct: number; pnlSol?: number; pnlSolPct?: number }, solUsd: number): { sol: number; pct: number; inSol: boolean } {
  if (h.pnlSol !== undefined && h.pnlSolPct !== undefined) return { sol: h.pnlSol, pct: h.pnlSolPct, inSol: true };
  return { sol: h.pnlUsd / solUsd, pct: h.pnlPct, inSol: false };
}

const num = (v: unknown): number => {
  const n = typeof v === 'number' ? v : parseFloat(String(v ?? ''));
  return Number.isFinite(n) ? n : 0;
};

/** One entry of Meteora's /positions/{pool}/pnl list. */
export function poolPosition(p: any): PoolPosition {
  return {
    address: String(p.positionAddress),
    created: num(p.createdAt),
    closed: p.isClosed ? num(p.closedAt) : undefined,
    depositSol: num(p.allTimeDeposits?.total?.sol),
    withdrawSol: num(p.allTimeWithdrawals?.total?.sol),
    depositUsd: num(p.allTimeDeposits?.total?.usd),
    withdrawUsd: num(p.allTimeWithdrawals?.total?.usd),
    pnlUsd: num(p.pnlUsd),
    pnlPct: num(p.pnlPctChange),
    pnlSol: optNum(p.pnlSol),
    pnlSolPct: optNum(p.pnlSolPctChange),
  };
}

/**
 * Each open position's chain, newest first: the open one, the one it replaced, and so on. A link joins a
 * position to one that closed within REBALANCE_GAP_S of its opening, nearest in time and in value (what
 * left the old one ≈ what went into the new one); each position joins at most one chain.
 */
export function runChains(ps: readonly PoolPosition[], gapS = REBALANCE_GAP_S): Map<string, PoolPosition[]> {
  const links: { next: PoolPosition; prev: PoolPosition; score: number }[] = [];
  for (const next of ps)
    for (const prev of ps) {
      if (prev === next || prev.closed === undefined || prev.created >= next.created) continue;
      const dt = Math.abs(next.created - prev.closed);
      if (dt > gapS) continue;
      const v = Math.max(prev.withdrawSol, next.depositSol, 1e-9);
      links.push({ next, prev, score: dt / gapS + Math.abs(prev.withdrawSol - next.depositSol) / v });
    }
  links.sort((a, b) => a.score - b.score);
  const before = new Map<PoolPosition, PoolPosition>();
  const taken = new Set<PoolPosition>();
  for (const l of links) {
    if (before.has(l.next) || taken.has(l.prev)) continue;
    before.set(l.next, l.prev);
    taken.add(l.prev);
  }
  const out = new Map<string, PoolPosition[]>();
  for (const head of ps.filter((p) => p.closed === undefined)) {
    const chain = [head];
    for (let p = before.get(head); p && chain.length < 500; p = before.get(p)) chain.push(p);
    out.set(head.address, chain);
  }
  return out;
}

/** The part of a position event that tells a rebalance from a new position: its transaction and slot. */
export interface LinkEvent {
  type: string;
  /** Epoch ms. */
  t: number;
  sig?: string;
  slot?: number;
}

/**
 * Whether `next` was opened by the HawkFi rebalance that closed `prev`: the old position's last withdrawal
 * and the new one's first deposit are in the same transaction, or within 2 slots (about a second). Your
 * own reopens land in later blocks (scamsem: 46 and 51 s). Undefined when either event isn't read yet:
 * the caller waits rather than guessing by time.
 */
export function rebalanceLink(prev: readonly LinkEvent[], next: readonly LinkEvent[]): boolean | undefined {
  const out = prev.filter((e) => e.type === 'remove').sort((a, b) => a.t - b.t || (a.slot ?? 0) - (b.slot ?? 0)).at(-1);
  const into = next.filter((e) => e.type === 'add').sort((a, b) => a.t - b.t || (a.slot ?? 0) - (b.slot ?? 0))[0];
  if (!out || !into) return undefined;
  if (out.sig && into.sig && out.sig === into.sig) return true;
  if (out.slot === undefined || into.slot === undefined) return undefined;
  return Math.abs(into.slot - out.slot) <= 2;
}

/**
 * A run (newest first, from runChains) cut at the first link the positions' events don't confirm as a
 * rebalance. `unknown` when a link couldn't be judged (events not read): the run isn't settled yet.
 */
export function verifiedChain(chain: readonly string[], events: (address: string) => readonly LinkEvent[] | undefined): { chain: string[]; unknown: boolean } {
  for (let i = 0; i + 1 < chain.length; i++) {
    const next = events(chain[i]);
    const prev = events(chain[i + 1]);
    const link = next && prev ? rebalanceLink(prev, next) : undefined;
    if (link === true) continue;
    return { chain: chain.slice(0, i + 1), unknown: link === undefined };
  }
  return { chain: [...chain], unknown: false };
}

/**
 * Splits a pool's holding into one per open position. The pool-wide balance and unclaimed fees are
 * shared out by each position's value (deposits − withdrawals + PnL); deposit and PnL are its own.
 * Positions Meteora's list doesn't have (yet) keep the pool's figures shared evenly.
 */
export function splitHolding(h: PoolHolding, ps: readonly PoolPosition[]): PoolHolding[] {
  if (h.positions.length < 2) return [h];
  const by = new Map(ps.map((p) => [p.address, p]));
  const value = (a: string): number | undefined => {
    const p = by.get(a);
    return p ? Math.max(0, p.depositUsd - p.withdrawUsd + p.pnlUsd) : undefined;
  };
  const vs = h.positions.map(value);
  const total = vs.reduce<number>((s, v) => s + (v ?? 0), 0);
  const known = vs.every((v) => v !== undefined) && total > 0;
  return h.positions.map((a, i) => {
    const share = known ? vs[i]! / total : 1 / h.positions.length;
    const p = by.get(a);
    return {
      ...h,
      positions: [a],
      positionsOutOfRange: h.positionsOutOfRange.filter((x) => x === a),
      balancesUsd: h.balancesUsd * share,
      balancesSol: h.balancesSol !== undefined ? h.balancesSol * share : undefined,
      unclaimedFeesUsd: h.unclaimedFeesUsd * share,
      totalDepositUsd: p ? p.depositUsd : h.totalDepositUsd * share,
      pnlUsd: p ? p.pnlUsd : h.pnlUsd * share,
      pnlPct: p ? p.pnlPct : h.pnlPct,
      pnlSol: p ? p.pnlSol : h.pnlSol !== undefined ? h.pnlSol * share : undefined,
      pnlSolPct: p ? p.pnlSolPct : h.pnlSolPct,
    };
  });
}

/**
 * Which card each open position in one pool belongs to, kept across refreshes so a card's peak, low,
 * age and logs carry on. '' is the pool's first card (ids from before cards were per position).
 * - A position already seen keeps its card.
 * - A HawkFi position that replaced one (its chain) takes over that one's card.
 * - The only position in a pool that had one card last time takes over that card (a rebalance not
 *   traced yet).
 * - Otherwise a new card: '' when no other card in the pool uses it, else a short tag made from the
 *   position's address (cardTag; the address itself stays out of ids and logs).
 */
export function cardKeys(open: readonly string[], known: ReadonlyMap<string, string>, chains: ReadonlyMap<string, readonly string[]>, lastKeys: readonly string[]): Map<string, string> {
  const out = new Map<string, string>();
  const used = new Set<string>();
  const take = (a: string, k: string): void => {
    out.set(a, k);
    used.add(k);
  };
  for (const a of open) {
    const k = known.get(a);
    if (k !== undefined && !used.has(k)) take(a, k);
  }
  for (const a of open) {
    if (out.has(a)) continue;
    const k = (chains.get(a) ?? []).map((x) => known.get(x)).find((x) => x !== undefined && !used.has(x));
    if (k !== undefined) take(a, k);
  }
  if (open.length === 1 && !out.has(open[0]) && lastKeys.length === 1) take(open[0], lastKeys[0]);
  for (const a of open) if (!out.has(a)) take(a, used.has('') ? cardTag(a) : '');
  return out;
}

/** A card's id: wallet and pool, plus the card's key when the pool has more than one. */
export function holdingId(h: Pick<PoolHolding, 'wallet' | 'poolAddress' | 'card'>): string {
  return h.card ? `${h.wallet.address}:${h.poolAddress}:${h.card}` : `${h.wallet.address}:${h.poolAddress}`;
}

/** Numbers the cards of pools you hold more than one position in, oldest first (1 of 2, 2 of 2). */
export function numberCards<T extends PoolHolding>(hs: T[]): T[] {
  const by = new Map<string, T[]>();
  for (const h of hs) by.set(`${h.wallet.address}:${h.poolAddress}`, [...(by.get(`${h.wallet.address}:${h.poolAddress}`) ?? []), h]);
  const no = new Map<T, { n: number; of: number }>();
  for (const g of by.values()) {
    if (g.length < 2) continue;
    [...g].sort((a, b) => (a.runStart ?? a.openedAt ?? Infinity) - (b.runStart ?? b.openedAt ?? Infinity)).forEach((h, i) => no.set(h, { n: i + 1, of: g.length }));
  }
  return hs.map((h) => (no.has(h) ? { ...h, cardNo: no.get(h) } : h));
}

/** A short, stable tag for a card (6 characters, base 36) that doesn't reveal the position's address. */
export function cardTag(address: string): string {
  let h = 5381;
  for (let i = 0; i < address.length; i++) h = ((h * 33) ^ address.charCodeAt(i)) >>> 0;
  return h.toString(36).padStart(6, '0').slice(-6);
}

/** A DOM-safe id for a position's card (`card-<id>` on the page). */
export function cardDomId(rowId: string): string {
  return rowId.replace(/[^A-Za-z0-9]/g, '').slice(-24);
}
