/**
 * Your own trading history per wallet: closed positions (Meteora) turned into holdings, their real
 * results and a cumulative net series. HawkFi wallets chain rebalances (a position closed and the
 * next opened in the same pool within 15 minutes) into one holding; direct wallets don't (each close
 * is real). Pure, so it can be tested; PersonalService fetches and stores.
 */

export interface ClosedPosition {
  pool: string;
  pair: string;
  /** Epoch seconds. */
  created: number;
  closed: number;
  depositSol: number;
  withdrawSol: number;
  feesSol: number;
  /** Fees in USD at claim time (Meteora), when known. */
  feesUsd?: number;
}

export interface Holding {
  pool: string;
  pair: string;
  open: number;
  close: number;
  positions: number;
  /** The most SOL deployed at once (parallel positions add up; a rebalance re-deposits the same money). */
  capitalSol: number;
  netSol: number;
  netPct: number;
  /** Result after each position closed (epoch s, % of capital): exact at those points. */
  path: [number, number][];
}

/**
 * A HawkFi rebalance: the next position opens within this long of the last close. HawkFi closes and
 * reopens in the same second (1,827 of your 1,852 close-reopen pairs had a 0 s gap); the other 25 came
 * 16-180 s later and were you closing and opening a new position: a new run. 90 s chained those (scamsem
 * #1 counted two earlier closed positions' taken profit: +23% at -34%).
 */
export const REBALANCE_GAP_S = 10;

export function holdings(positions: ClosedPosition[], hawkfi: boolean): Holding[] {
  const byPool = new Map<string, ClosedPosition[]>();
  for (const p of positions) byPool.set(p.pool, [...(byPool.get(p.pool) ?? []), p]);
  const out: Holding[] = [];
  for (const xs of byPool.values()) {
    xs.sort((a, b) => a.created - b.created);
    const chains: ClosedPosition[][] = [];
    for (const p of xs) {
      const cur = chains.at(-1);
      if (hawkfi && cur && p.created - Math.max(...cur.map((c) => c.closed)) <= REBALANCE_GAP_S) cur.push(p);
      else chains.push([p]);
    }
    for (const c of chains) {
      const h = toHolding(c);
      if (h) out.push(h);
    }
  }
  return out.sort((a, b) => a.close - b.close);
}

function toHolding(c: ClosedPosition[]): Holding | undefined {
  const events = [...c.map((p) => [p.created, p.depositSol] as const), ...c.map((p) => [p.closed, -p.depositSol] as const)].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let live = 0;
  let cap = 0;
  for (const [, d] of events) {
    live += d;
    cap = Math.max(cap, live);
  }
  if (cap <= 0) return undefined;
  let net = 0;
  const path: [number, number][] = [[c[0].created, 0]];
  for (const p of [...c].sort((a, b) => a.closed - b.closed)) {
    net += p.withdrawSol + p.feesSol - p.depositSol;
    path.push([p.closed, (net / cap) * 100]);
  }
  return { pool: c[0].pool, pair: c[0].pair, open: c[0].created, close: Math.max(...c.map((p) => p.closed)), positions: c.length, capitalSol: cap, netSol: net, netPct: (net / cap) * 100, path };
}

/** Cumulative net SOL after each holding closed, oldest first (for the sparkline). */
export function cumulative(hs: Holding[]): [number, number][] {
  let sum = 0;
  return [...hs].sort((a, b) => a.close - b.close).map((h) => [h.close, (sum += h.netSol)]);
}

export interface WalletSummary {
  holdings: number;
  winners: number;
  netSol: number;
  /** Fees collected (gross: Meteora's claim amounts, before any HawkFi cut). */
  feesSol: number;
  feesUsd: number;
  /** Fees and net per month and per ISO week (newest first). */
  byMonth: PeriodRow[];
  byWeek: PeriodRow[];
  /** Holdings that reached −5% (realised) and how many got back to even. */
  dipped5: number;
  backFrom5: number;
}

export interface PeriodRow {
  period: string;
  feesSol: number;
  netSol: number;
  holdings: number;
}

/** "2026-10" and "2026-W44" (ISO week) for an epoch-seconds time. */
export function periodKeys(s: number): { month: string; week: string } {
  const d = new Date(s * 1000);
  const month = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const y0 = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  const wk = Math.ceil(((t.getTime() - y0.getTime()) / 86_400_000 + 1) / 7);
  return { month, week: `${t.getUTCFullYear()}-W${String(wk).padStart(2, '0')}` };
}

function periods(positions: ClosedPosition[], hs: Holding[], key: 'month' | 'week'): PeriodRow[] {
  const m = new Map<string, PeriodRow>();
  const row = (k: string) => m.get(k) ?? m.set(k, { period: k, feesSol: 0, netSol: 0, holdings: 0 }).get(k)!;
  for (const p of positions) row(periodKeys(p.closed)[key]).feesSol += p.feesSol;
  for (const h of hs) {
    const r = row(periodKeys(h.close)[key]);
    r.netSol += h.netSol;
    r.holdings++;
  }
  return [...m.values()].sort((a, b) => b.period.localeCompare(a.period));
}

/** HawkFi keeps a share of the fees it claims (8% per its FAQ; seen as a 92% re-add after each claim). */
export function hawkfiFee(feesSol: number, hawkfi: boolean, ratePct: number): number {
  return hawkfi ? (feesSol * Math.max(0, ratePct)) / 100 : 0;
}

export function summary(hs: Holding[], positions: ClosedPosition[] = []): WalletSummary {
  const dipped = hs.filter((h) => h.path.some(([, v]) => v <= -5));
  const back = dipped.filter((h) => {
    const i = h.path.findIndex(([, v]) => v <= -5);
    return h.path.slice(i + 1).some(([, v]) => v >= 0);
  });
  return {
    holdings: hs.length,
    winners: hs.filter((h) => h.netSol > 0).length,
    netSol: hs.reduce((s, h) => s + h.netSol, 0),
    feesSol: positions.reduce((s, p) => s + p.feesSol, 0),
    feesUsd: positions.reduce((s, p) => s + (p.feesUsd ?? 0), 0),
    byMonth: periods(positions, hs, 'month'),
    byWeek: periods(positions, hs, 'week'),
    dipped5: dipped.length,
    backFrom5: back.length,
  };
}

/** How far a wallet's history is caught up: pools fetched of pools known, and dates. */
export interface HistoryProgress {
  poolsKnown: number;
  poolsDone: number;
  positionsKnown?: number;
  positionsDone: number;
  /** Oldest open we have read, and the oldest close the source lists (epoch s). */
  backTo?: number;
  earliestAvailable?: number;
}

export function progressPct(p: HistoryProgress): number {
  return p.poolsKnown ? Math.round((p.poolsDone / p.poolsKnown) * 100) : 0;
}

/** SVG polyline points for a sparkline of `w`×`h` (empty below two points). */
export function sparkPoints(series: [number, number][], w: number, h: number): string {
  if (series.length < 2) return '';
  const xs = series.map(([t]) => t);
  const ys = series.map(([, v]) => v);
  const [x0, x1] = [Math.min(...xs), Math.max(...xs)];
  const [y0, y1] = [Math.min(0, ...ys), Math.max(0, ...ys)];
  const sx = (t: number) => (x1 > x0 ? ((t - x0) / (x1 - x0)) * w : 0);
  const sy = (v: number) => (y1 > y0 ? h - ((v - y0) / (y1 - y0)) * h : h / 2);
  return series.map(([t, v]) => `${sx(t).toFixed(1)},${sy(v).toFixed(1)}`).join(' ');
}

/** The y of zero on the same scale (for a baseline). */
export function sparkZero(series: [number, number][], h: number): number {
  const ys = series.map(([, v]) => v);
  const [y0, y1] = [Math.min(0, ...ys), Math.max(0, ...ys)];
  return y1 > y0 ? h - ((0 - y0) / (y1 - y0)) * h : h / 2;
}

/** After a holding first reached −`pct`% (realised), how many got back to even. */
export function afterDip(hs: Holding[], pct: number): { n: number; back: number } {
  let n = 0;
  let back = 0;
  for (const h of hs) {
    const i = h.path.findIndex(([, v]) => v <= -pct);
    if (i < 0) continue;
    n++;
    if (h.path.slice(i + 1).some(([, v]) => v >= 0)) back++;
  }
  return { n, back };
}

/** Holdings still losing at their first close `hours` or more after opening: how many ended lower than that. */
export function losingAfter(hs: Holding[], hours: number): { n: number; endedLower: number } {
  let n = 0;
  let endedLower = 0;
  for (const h of hs) {
    const at = h.path.find(([t]) => t >= h.open + hours * 3600);
    if (!at || at[1] >= 0) continue;
    n++;
    if (h.netPct < at[1]) endedLower++;
  }
  return { n, endedLower };
}

export interface Bucket {
  label: string;
  holdings: number;
  winners: number;
  netSol: number;
}

const bucket = (label: string, hs: Holding[]): Bucket => ({ label, holdings: hs.length, winners: hs.filter((h) => h.netSol > 0).length, netSol: hs.reduce((s, h) => s + h.netSol, 0) });

/** Pool age at open (Meteora's pool creation time, epoch s): under 6h, 6-48h, 2 days+. */
export function poolAgeBucket(hs: Holding[], poolCreated: Map<string, number>, ageH: number): Bucket | undefined {
  const [lo, hi, label] = ageH < 6 ? [0, 6, 'pools under 6h old'] : ageH < 48 ? [6, 48, 'pools 6-48h old'] : [48, Infinity, 'pools 2 days+ old'];
  const xs = hs.filter((h) => {
    const c = poolCreated.get(h.pool);
    if (!c) return false;
    const a = (h.open - c) / 3600;
    return a >= lo && a < hi;
  });
  return xs.length ? bucket(label, xs) : undefined;
}

/** Opens in the same 6-hour block of the day (UTC). */
export function hourBucket(hs: Holding[], hourUtc: number): Bucket | undefined {
  const lo = Math.floor(hourUtc / 6) * 6;
  const xs = hs.filter((h) => Math.floor(new Date(h.open * 1000).getUTCHours() / 6) * 6 === lo);
  const pad = (n: number) => String(n).padStart(2, '0');
  return xs.length ? bucket(`opens ${pad(lo)}:00-${pad(lo + 6)}:00 UTC`, xs) : undefined;
}

/** The realised part of a run in one pool: positions opened since `sinceS` (rebalance gap allowed). */
export function realisedRun(positions: ClosedPosition[], pool: string, sinceS: number): { netSol: number; capitalSol: number; positions: number } | undefined {
  const xs = positions.filter((p) => p.pool === pool && p.created >= sinceS - REBALANCE_GAP_S);
  if (!xs.length) return undefined;
  const h = toHolding([...xs].sort((a, b) => a.created - b.created));
  return h ? { netSol: h.netSol, capitalSol: h.capitalSol, positions: xs.length } : undefined;
}

/** One stop level replayed on your closed holdings (realised path). */
export interface StopTestRow {
  pct: number;
  /** SOL the stop would have saved (+) or cost (−) against what you did. */
  savedSol: number;
  /** Holdings where it fired. */
  fired: number;
  /** Of those, how many would have ended better without it (it fired before a recovery). */
  firedBeforeRecovery: number;
  /** Saved in the first and second half of the period (by open time), to see if it's stable. */
  firstHalfSol: number;
  secondHalfSol: number;
}

/**
 * Replays stops on the realised paths: a stop at −X% closes the holding at the first close at or
 * below −X% (exact at those points; a loss inside one position shows only when it closes).
 */
export function stopTest(hs: Holding[], pcts: number[]): StopTestRow[] {
  const opens = hs.map((h) => h.open).sort((a, b) => a - b);
  const mid = opens.length ? opens[Math.floor(opens.length / 2)] : 0;
  return pcts.map((pct) => {
    const row: StopTestRow = { pct, savedSol: 0, fired: 0, firedBeforeRecovery: 0, firstHalfSol: 0, secondHalfSol: 0 };
    for (const h of hs) {
      const hit = h.path.find(([, v]) => v <= -pct);
      if (!hit) continue;
      row.fired++;
      const atStop = (hit[1] / 100) * h.capitalSol;
      const d = atStop - h.netSol;
      if (d < 0) row.firedBeforeRecovery++;
      row.savedSol += d;
      if (h.open < mid) row.firstHalfSol += d;
      else row.secondHalfSol += d;
    }
    return row;
  });
}

/** A closed Meteora DAMM v2 position: only for the wallet's fee and net totals, never for learning or advice. */
export interface DammClosed {
  pool: string;
  name: string;
  /** Epoch seconds. */
  created: number;
  closed: number;
  feesSol: number;
  feesUsd: number;
  netSol: number;
  /** Why the row can't be valued in SOL (left out of the totals), when it can't. */
  flag?: string;
  /** Re-valued: how far Meteora's PnL was from this net. */
  note?: string;
}

/** One amount of a DAMM v2 position, split into its SOL side and its token side. */
export interface DammAmount {
  /** SOL on the SOL side. */
  sol: number;
  /** Tokens on the other side, and Meteora's SOL value for them (from its price, which can be broken). */
  tokens: number;
  tokensSol: number;
  usd: number;
}

/** A DAMM v2 position's amounts. `solSide` false: neither side is SOL (e.g. a USDC pool). */
export interface DammRaw {
  solSide: boolean;
  deposits: DammAmount;
  withdraws: DammAmount;
  splitIn: DammAmount;
  splitOut: DammAmount;
  fees: DammAmount;
  /** Meteora's own PnL in SOL. */
  pnlSol: number;
}

/**
 * Net in SOL for a DAMM v2 position. DAMM v2 opens 50/50, so a deposit is worth about twice its SOL
 * side (the token side valued at entry), whatever a broken price says later. Withdrawals and fees count
 * the SOL side plus the token side at Meteora's value, unless that value is far above the entry price
 * (a broken price), then the token side counts 0 (as in a rug). A loss is never more than the deposit.
 * No SOL side: Meteora's PnL, ignored only when it's impossible (a loss bigger than the deposit, or
 * SOL values implying an impossible SOL price).
 */
export function dammNet(r: DammRaw): { netSol: number; flag?: string; note?: string } {
  if (!r.solSide) {
    const inSol = r.deposits.sol + r.deposits.tokensSol + r.splitIn.sol + r.splitIn.tokensSol;
    const inUsd = r.deposits.usd + r.splitIn.usd;
    const price = inSol > 0 ? inUsd / inSol : undefined;
    if (price !== undefined && inUsd > 1 && (price < 20 || price > 2000)) return { netSol: r.pnlSol, flag: `no SOL side and mispriced (SOL at $${price.toFixed(0)})` };
    if (r.pnlSol < -inSol * 1.01 - 0.01) return { netSol: r.pnlSol, flag: `no SOL side and a ${(-r.pnlSol).toFixed(1)} SOL loss on ${inSol.toFixed(1)} SOL deposited` };
    return { netSol: r.pnlSol };
  }
  const tokensIn = r.deposits.tokens + r.splitIn.tokens;
  const solIn = r.deposits.sol + r.splitIn.sol;
  // Entry price (SOL per token) from the 50/50 deposit; none when it went in single-sided.
  const entry = tokensIn > 0 && solIn > 0 ? solIn / tokensIn : undefined;
  const depositSol = tokensIn > 0 ? 2 * solIn : solIn + r.deposits.tokensSol + r.splitIn.tokensSol;
  const tokenValue = (a: DammAmount) => {
    if (!(a.tokens > 0)) return 0;
    const px = a.tokensSol / a.tokens;
    return entry !== undefined && px > entry * 50 ? 0 : a.tokensSol;
  };
  const out = r.withdraws.sol + tokenValue(r.withdraws) + r.splitOut.sol + tokenValue(r.splitOut) + r.fees.sol + tokenValue(r.fees);
  const netSol = Math.max(-depositSol, out - depositSol);
  const off = Math.abs(netSol - r.pnlSol) > Math.max(0.5, 0.25 * depositSol);
  return off ? { netSol, note: `Meteora said ${r.pnlSol.toFixed(2)} SOL` } : { netSol };
}

export interface DammSummary {
  positions: number;
  /** Rows left out because they can't be valued in SOL. */
  flagged: number;
  flaggedNetSol: number;
  flaggedRows: { name: string; closed: number; netSol: number; flag: string }[];
  /** Rows whose net differs from Meteora's PnL (re-valued 50/50), with what Meteora said. */
  revalued: { name: string; closed: number; netSol: number; note: string }[];
  feesSol: number;
  feesUsd: number;
  netSol: number;
  /** Oldest close read (epoch s). */
  earliest?: number;
  byMonth: { period: string; feesSol: number; netSol: number; positions: number }[];
}

export function dammSummary(all: DammClosed[]): DammSummary {
  const bad = all.filter((x) => x.flag);
  const xs = all.filter((x) => !x.flag);
  const m = new Map<string, { period: string; feesSol: number; netSol: number; positions: number }>();
  for (const x of xs) {
    const k = periodKeys(x.closed).month;
    const r = m.get(k) ?? m.set(k, { period: k, feesSol: 0, netSol: 0, positions: 0 }).get(k)!;
    r.feesSol += x.feesSol;
    r.netSol += x.netSol;
    r.positions++;
  }
  return {
    positions: xs.length,
    flagged: bad.length,
    flaggedNetSol: bad.reduce((s, x) => s + x.netSol, 0),
    flaggedRows: bad.map((x) => ({ name: x.name, closed: x.closed, netSol: x.netSol, flag: x.flag! })),
    revalued: xs.filter((x) => x.note).map((x) => ({ name: x.name, closed: x.closed, netSol: x.netSol, note: x.note! })),
    feesSol: xs.reduce((s, x) => s + x.feesSol, 0),
    feesUsd: xs.reduce((s, x) => s + x.feesUsd, 0),
    netSol: xs.reduce((s, x) => s + x.netSol, 0),
    earliest: xs.length ? Math.min(...xs.map((x) => x.closed)) : undefined,
    byMonth: [...m.values()].sort((a, b) => b.period.localeCompare(a.period)),
  };
}

/** One Meteora position event (add, remove, claim_fee), with token amounts and USD values. */
export interface PositionEvent {
  type: string;
  /** Epoch ms. */
  t: number;
  /** Token amount (token X) and SOL (token Y), as Meteora reports them. */
  x: number;
  y: number;
  xUsd: number;
  /** USD value of the SOL side, when known. */
  yUsd?: number;
  /** Its transaction and slot: a rebalance closes and reopens in the same one (cards.ts rebalanceLink). */
  sig?: string;
  slot?: number;
}

/** A run's own money, from its positions' events (in-run moves netted out). */
export interface RunAccount {
  /** SOL (and tokens, valued when they went in) that came in from the wallet: the base for %. */
  freshSol: number;
  /** SOL and tokens that left the run and weren't put back (to the wallet, or HawkFi's cut). */
  leftSol: number;
  leftTokens: number;
  /** Fees claimed over the run, SOL. */
  claimsSol: number;
}

/**
 * HawkFi re-ranges by removing and adding inside a position, moves between positions, and compounds
 * by claiming fees and adding them back. Meteora's all-time deposits count every one of those adds,
 * so they overstate the capital (tipr: 10.25 SOL for a 0.9 SOL run). Here removes and claims fill a
 * cash buffer, adds draw from it first, and only the rest of an add is fresh capital. Events oldest
 * first; adds at the same time as a remove or claim come after them. SOL is token Y.
 */
export function runAccount(events: PositionEvent[], solUsd: number): RunAccount {
  // Value-based (USD at each event, in SOL at today's price): HawkFi swaps SOL and the token between a
  // remove and the next add, so counting the two sides apart would call the swapped side new money.
  const evs = [...events].sort((a, b) => a.t - b.t || Number(a.type === 'add') - Number(b.type === 'add'));
  let buf = 0;
  let freshSol = 0;
  let claimsSol = 0;
  const sol = (e: PositionEvent) => (solUsd > 0 ? ((e.xUsd ?? 0) + (e.yUsd ?? e.y * solUsd)) / solUsd : 0);
  for (const e of evs) {
    const v = sol(e);
    if (e.type === 'remove' || e.type === 'claim_fee') {
      buf += v;
      if (e.type === 'claim_fee') claimsSol += v;
    } else if (e.type === 'add') {
      const u = Math.min(buf, v);
      buf -= u;
      freshSol += v - u;
    }
  }
  return { freshSol, leftSol: buf, leftTokens: 0, claimsSol };
}

/** A closed run rebuilt from its positions' events: fresh capital, and its result at each moment all of it was out (after HawkFi's cut). */
export interface RunPath {
  /** First position's address: the run's key. */
  key: string;
  freshSol: number;
  /** [epoch s, % of fresh capital] at each point the whole run was out of positions (a rebalance or the close). */
  path: [number, number][];
}

/**
 * Value-based (USD at each event), so SOL↔token swaps inside the run are internal. Removes and claims
 * fill a buffer that adds draw from; the rest of an add is fresh. A point is taken at a position's
 * last remove when no other position of the run was open before it.
 */
export function runPath(key: string, events: (PositionEvent & { pos: string; yUsd: number })[], solIsX: boolean, feePct: number): RunPath | undefined {
  const evs = [...events].sort((a, b) => a.t - b.t || Number(a.type === 'add') - Number(b.type === 'add'));
  const lastRemove = new Map<string, number>();
  const firstAdd = new Map<string, number>();
  for (const e of evs) {
    if (e.type === 'remove') lastRemove.set(e.pos, e.t);
    if (e.type === 'add' && !firstAdd.has(e.pos)) firstAdd.set(e.pos, e.t);
  }
  let buf = 0;
  let freshUsd = 0;
  let claimsUsd = 0;
  let solPx = 0;
  let freshSol = 0;
  const path: [number, number][] = [];
  for (const e of evs) {
    const solAmt = solIsX ? e.x : e.y;
    const solUsd = solIsX ? e.xUsd : e.yUsd;
    if (solAmt > 0 && solUsd > 0) solPx = solUsd / solAmt;
    const v = e.xUsd + e.yUsd;
    if (e.type === 'remove' || e.type === 'claim_fee') {
      buf += v;
      if (e.type === 'claim_fee') claimsUsd += v;
    } else if (e.type === 'add') {
      const u = Math.min(buf, v);
      buf -= u;
      freshUsd += v - u;
      if (solPx > 0) freshSol += (v - u) / solPx;
    }
    if (e.type === 'remove' && lastRemove.get(e.pos) === e.t && freshUsd > 0) {
      const open = [...firstAdd].some(([pos, t]) => t < e.t && (lastRemove.get(pos) ?? Infinity) > e.t);
      if (!open) path.push([e.t / 1000, ((buf - freshUsd - (claimsUsd * feePct) / 100) / freshUsd) * 100]);
    }
  }
  return freshSol > 0.05 && path.length ? { key, freshSol, path } : undefined;
}

export interface TpAdvice {
  /** Runs that reached the current level (or all runs, from the open). */
  runs: number;
  /** The suggested TP (% of your deposits) and how often runs from here reached it. */
  tp: number;
  pReach: number;
  /** Chances of the next levels from here. */
  ladder: { tp: number; p: number }[];
  /** SOL your runs would have made at the suggested TP vs what they did. */
  solAtTp: number;
  solActual: number;
}

/**
 * The walk-away TP from your own runs: of the runs that reached `nowPct` (all runs below +5%), how
 * often each higher level was reached afterwards, and which TP, at least 5 points above, would have
 * made the most SOL (exiting at the first point at or above it, else at the close), never below
 * `floorPct`. Levels within
 * `noiseSol` of the best count as a tie and the lowest wins.
 */
export function tpAdvice(runs: RunPath[], nowPct: number, noiseSol = 1, floorPct = 10): TpAdvice | undefined {
  const from = nowPct >= 5 ? nowPct : 0;
  const xs = runs.filter((r) => from === 0 || r.path.some(([, v]) => v >= from));
  if (xs.length < 15) return undefined;
  const after = (r: RunPath) => (from === 0 ? r.path : r.path.slice(r.path.findIndex(([, v]) => v >= from)));
  const final = (r: RunPath) => r.path[r.path.length - 1][1];
  const reach = (y: number) => xs.filter((r) => after(r).some(([, v]) => v >= y)).length / xs.length;
  const sol = (y: number) => xs.reduce((s, r) => s + ((after(r).find(([, v]) => v >= y)?.[1] ?? final(r)) / 100) * r.freshSol, 0);
  // Never below your minimum gain (10%: you don't open for less).
  const lo = Math.max(Math.ceil(from + 5), floorPct);
  const scored = Array.from({ length: Math.max(0, 61 - lo) }, (_, i) => lo + i).map((y) => ({ y, s: sol(y) }));
  if (!scored.length) return undefined;
  const best = Math.max(...scored.map((x) => x.s));
  const pick = scored.find((x) => x.s >= best - noiseSol)!;
  const ladder = [10, 15, 25, 40, 60, 100].filter((y) => y > from + 2).slice(0, 3).map((y) => ({ tp: y, p: reach(y) }));
  return { runs: xs.length, tp: pick.y, pReach: reach(pick.y), ladder, solAtTp: pick.s, solActual: xs.reduce((s, r) => s + (final(r) / 100) * r.freshSol, 0) };
}

/** A set of position addresses as one comparable string. */
export function positionSet(addrs: readonly string[]): string {
  return [...addrs].sort().join(',');
}

/**
 * Whether a run account (or a value read) still covers the pool's open positions. A second position
 * opened, or a rebalance, since it was read: the deposits and the value would cover different positions.
 * Older reads that didn't record their positions are taken as current.
 */
export function coversPositions(readFor: string | undefined, positions: readonly string[]): boolean {
  return readFor === undefined || readFor === positionSet(positions);
}
