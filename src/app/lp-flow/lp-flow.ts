/**
 * LP flow: are other LPs entering or leaving a pool you hold? Display and log only; no verdict, alert
 * or stop uses it until it has been tested against outcomes. Pure, so it can be tested.
 *
 * Liquidity is measured at each bin's own price (amount_y + amount_x × bin price, in SOL). A swap moves
 * a bin between its two tokens at that bin's price, so this total doesn't move with price: only adds
 * and removes change it. Your own positions are taken out, so your own rebalances don't count.
 */

/** Every threshold in one place. Picked before looking at any data (not tuned); to be tested on the log. */
export const LP_FLOW = {
  /** Windows, minutes. */
  shortMin: 5,
  longMin: 15,
  /** A window needs a snapshot at least this share of its length old, else it's still warming up. */
  minSpan: 0.8,
  /** Liquidity change over the long window that counts as a trend on its own, %. */
  trendPct: 10,
  /** Smaller liquidity change that counts when the (non-bot) LP count agrees, % and LPs. */
  leanPct: 3,
  leanCount: 3,
  /** Leaving fast: this drop over the long window, or `fastShortPct` over the short one, %. */
  fastLongPct: 20,
  fastShortPct: 10,
  /** Snapshots kept, minutes. */
  keepMin: 20,
} as const;

/** One poll of a pool. */
export interface FlowSnapshot {
  t: number;
  /** Open positions of other LPs (yours left out): position → owner. */
  positions: ReadonlyMap<string, string>;
  /** Other LPs' liquidity at bin prices, SOL. */
  otherSol: number;
}

export type OwnerKind = 'bot' | 'known' | 'other';

export interface Flow {
  /** Minutes actually covered (the oldest usable snapshot). */
  spanMin: number;
  /** Positions opened and closed by LPs that aren't bots. */
  opened: number;
  closed: number;
  /** By bots (20+ positions a day): shown apart so churn doesn't read as a trend. */
  botOpened: number;
  botClosed: number;
  /** Known winners (your list or a winning record) who opened or closed a position. */
  knownIn: number;
  knownOut: number;
  netSol: number;
  netPct: number;
}

/** Fixed-price liquidity of some bins, in SOL: y + x × the bin's price (raw units, as the pool stores them). */
export function binPriceSol(bins: ReadonlyMap<number, { x: bigint; y: bigint }>, binStep: number, solIsY: boolean): number {
  const step = 1 + binStep / 10000;
  let s = 0;
  for (const [id, b] of bins) {
    const p = Math.pow(step, id);
    // Y per X at the bin; with SOL as X the value is counted in X.
    s += solIsY ? Number(b.y) + Number(b.x) * p : Number(b.x) + Number(b.y) / p;
  }
  return s / 1e9;
}

/** Your share of that liquidity, from your positions' shares of each bin. */
export function ownBinPriceSol(
  bins: ReadonlyMap<number, { x: bigint; y: bigint; supply: bigint }>,
  shapes: readonly { lower: number; shares: readonly bigint[] }[],
  binStep: number,
  solIsY: boolean,
): number {
  const step = 1 + binStep / 10000;
  let s = 0;
  for (const sh of shapes) {
    sh.shares.forEach((share, i) => {
      const id = sh.lower + i;
      const b = bins.get(id);
      if (!b || !b.supply || !share) return;
      const frac = Number((share * 1_000_000n) / b.supply) / 1_000_000;
      const p = Math.pow(step, id);
      s += frac * (solIsY ? Number(b.y) + Number(b.x) * p : Number(b.x) + Number(b.y) / p);
    });
  }
  return s / 1e9;
}

/** The flow over the last `windowMin` minutes, or undefined while the window is still warming up. */
export function flowOver(snaps: readonly FlowSnapshot[], now: number, windowMin: number, kind: (owner: string) => OwnerKind): Flow | undefined {
  const cur = snaps[snaps.length - 1];
  if (!cur) return undefined;
  const from = now - windowMin * 60_000;
  // The oldest snapshot inside the window, but old enough to cover most of it.
  const base = snaps.find((s) => s.t >= from - 30_000);
  if (!base || base === cur || now - base.t < windowMin * 60_000 * LP_FLOW.minSpan) return undefined;
  const f: Flow = { spanMin: (now - base.t) / 60_000, opened: 0, closed: 0, botOpened: 0, botClosed: 0, knownIn: 0, knownOut: 0, netSol: cur.otherSol - base.otherSol, netPct: 0 };
  f.netPct = base.otherSol > 0 ? (100 * f.netSol) / base.otherSol : 0;
  const count = (pos: string, owner: string, dir: 'in' | 'out') => {
    const k = kind(owner);
    if (k === 'bot') return dir === 'in' ? f.botOpened++ : f.botClosed++;
    if (dir === 'in') f.opened++;
    else f.closed++;
    if (k === 'known') dir === 'in' ? f.knownIn++ : f.knownOut++;
    return 0;
  };
  for (const [p, o] of cur.positions) if (!base.positions.has(p)) count(p, o, 'in');
  for (const [p, o] of base.positions) if (!cur.positions.has(p)) count(p, o, 'out');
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

/** "LPs leaving: +1 / −9 in 15m, −25% liquidity · 2 known out · bots +4/−3". */
export function flowText(level: FlowLevel, f: Flow): string {
  const head = level === 'entering' ? 'LPs entering' : level === 'steady' ? 'LPs steady' : 'LPs leaving';
  const known = [f.knownIn ? `${f.knownIn} known in` : '', f.knownOut ? `${f.knownOut} known out` : ''].filter(Boolean).join(', ');
  const bots = f.botOpened || f.botClosed ? ` · bots +${f.botOpened}/−${f.botClosed}` : '';
  return `${head}: +${f.opened} / −${f.closed} in ${Math.round(f.spanMin)}m, ${signed(f.netPct)}% liquidity${known ? ` · ${known}` : ''}${bots}`;
}
