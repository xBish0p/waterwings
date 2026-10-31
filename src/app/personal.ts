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

/** A rebalance: the next position opens within this long of the last close. */
export const REBALANCE_GAP_S = 15 * 60;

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
