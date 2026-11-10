/**
 * LP flow: are other LPs entering or leaving a pool you hold? Display and log only; no verdict, alert
 * or stop uses it until it has been tested against outcomes. Pure, so it can be tested.
 *
 * Readings come from the local server every minute (server/lp-flow.mjs). Liquidity is measured at each
 * bin's own price (amount_y + amount_x × bin price, in SOL): a swap moves a bin between its two tokens
 * at that bin's price, so this total doesn't move with price; only adds and removes change it. Your own
 * positions are taken out.
 */
import type { LpKind } from '../known-lps/known-lps';

/** Every threshold in one place. Picked before looking at any data (not tuned); to be tested on the log. */
export const LP_FLOW = {
  /** Windows, minutes. */
  shortMin: 5,
  longMin: 15,
  /** A window needs a reading at least this share of its length old, else it's still warming up. */
  minSpan: 0.8,
  /** Liquidity change over the long window that counts as a trend on its own, %. */
  trendPct: 10,
  /** Smaller liquidity change that counts when the LP count agrees (rebalances and scalpers aside), % and LPs. */
  leanPct: 3,
  leanCount: 3,
  /** Leaving fast: this drop over the long window, or `fastShortPct` over the short one, %. */
  fastLongPct: 20,
  fastShortPct: 10,
  /** A close and an open by the same owner this close together are one rebalance, minutes. */
  rebalanceMin: 3,
  /** Readings kept, minutes. */
  keepMin: 20,
} as const;

/** One reading of a pool (the server's, every minute). Positions are other LPs' only. */
export interface FlowReading {
  t: number;
  positions: number;
  otherSol: number;
  ownSol: number;
  ownUnread: number;
  /** Positions opened and closed since the previous reading: [position, owner]. */
  opened: [string, string][];
  closed: [string, string][];
}

export interface Flow {
  /** Minutes actually covered. */
  spanMin: number;
  /** Positions opened and closed by LPs that aren't scalpers, rebalances taken out. */
  opened: number;
  closed: number;
  /** Close-and-reopen pairs by the same owner: not an exit, not an entry. */
  rebalances: number;
  /** By scalpers (dozens of pools a day): shown apart so churn doesn't read as a trend. */
  scalperOpened: number;
  scalperClosed: number;
  /** Known winners (your list or a winning record) who opened or closed a position. */
  knownIn: number;
  knownOut: number;
  netSol: number;
  netPct: number;
}

/** The flow over the last `windowMin` minutes, or undefined while the window is still warming up. */
export function flowOver(readings: readonly FlowReading[], now: number, windowMin: number, kind: (owner: string) => LpKind): Flow | undefined {
  const cur = readings[readings.length - 1];
  if (!cur) return undefined;
  const from = now - windowMin * 60_000;
  const base = readings.find((r) => r.t >= from - 30_000);
  if (!base || base === cur || now - base.t < windowMin * 60_000 * LP_FLOW.minSpan) return undefined;
  const f: Flow = { spanMin: (now - base.t) / 60_000, opened: 0, closed: 0, rebalances: 0, scalperOpened: 0, scalperClosed: 0, knownIn: 0, knownOut: 0, netSol: cur.otherSol - base.otherSol, netPct: 0 };
  f.netPct = base.otherSol > 0 ? (100 * f.netSol) / base.otherSol : 0;
  // Changes after the base reading, in order.
  const opens: { t: number; owner: string; paired?: boolean }[] = [];
  const closes: { t: number; owner: string; paired?: boolean }[] = [];
  for (const r of readings) {
    if (r.t <= base.t) continue;
    for (const [, o] of r.opened) opens.push({ t: r.t, owner: o });
    for (const [, o] of r.closed) closes.push({ t: r.t, owner: o });
  }
  // Rebalances: each close pairs with the nearest unpaired open by the same owner within the limit.
  const limit = LP_FLOW.rebalanceMin * 60_000;
  for (const c of closes) {
    let best: (typeof opens)[number] | undefined;
    for (const o of opens) if (!o.paired && o.owner === c.owner && Math.abs(o.t - c.t) <= limit && (!best || Math.abs(o.t - c.t) < Math.abs(best.t - c.t))) best = o;
    if (best) {
      best.paired = c.paired = true;
      f.rebalances++;
    }
  }
  for (const o of opens) {
    if (o.paired) continue;
    const k = kind(o.owner);
    if (k === 'scalper') f.scalperOpened++;
    else {
      f.opened++;
      if (k === 'known') f.knownIn++;
    }
  }
  for (const c of closes) {
    if (c.paired) continue;
    const k = kind(c.owner);
    if (k === 'scalper') f.scalperClosed++;
    else {
      f.closed++;
      if (k === 'known') f.knownOut++;
    }
  }
  return f;
}

export type FlowLevel = 'entering' | 'leaving' | 'leaving-fast' | 'steady';

/** The momentum call from the two windows (the long one leads; the short one only flags a fast exit). */
export function flowLevel(short: Flow | undefined, long: Flow | undefined): FlowLevel | undefined {
  const f = long ?? short;
  if (!f) return undefined;
  const net = f.opened - f.closed;
  if (f.netPct <= -LP_FLOW.fastLongPct || (short && short.netPct <= -LP_FLOW.fastShortPct)) return 'leaving-fast';
  if (f.netPct <= -LP_FLOW.trendPct || (f.netPct <= -LP_FLOW.leanPct && net <= -LP_FLOW.leanCount)) return 'leaving';
  if (f.netPct >= LP_FLOW.trendPct || (f.netPct >= LP_FLOW.leanPct && net >= LP_FLOW.leanCount)) return 'entering';
  return 'steady';
}

const signed = (n: number, digits = 0) => `${n >= 0 ? '+' : '−'}${Math.abs(n).toFixed(digits)}`;

/** "LPs leaving: +1 / −9 in 15m, −25% liquidity · 2 known out · 4 rebalances · scalpers +4/−3". */
export function flowText(level: FlowLevel, f: Flow): string {
  const head = level === 'entering' ? 'LPs entering' : level === 'steady' ? 'LPs steady' : 'LPs leaving';
  const known = [f.knownIn ? `${f.knownIn} known in` : '', f.knownOut ? `${f.knownOut} known out` : ''].filter(Boolean).join(', ');
  const reb = f.rebalances ? ` · ${f.rebalances} rebalance${f.rebalances === 1 ? '' : 's'}` : '';
  const scalpers = f.scalperOpened || f.scalperClosed ? ` · scalpers +${f.scalperOpened}/−${f.scalperClosed}` : '';
  return `${head}: +${f.opened} / −${f.closed} in ${Math.round(f.spanMin)}m, ${signed(f.netPct)}% liquidity${known ? ` · ${known}` : ''}${reb}${scalpers}`;
}
