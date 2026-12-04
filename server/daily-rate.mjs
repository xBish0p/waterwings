// Your real rate, from the position log (data/position-log.jsonl: one row per open position per refresh,
// with its PnL in SOL, fee-inclusive, plus a heartbeat row per clean refresh). A position is its pool, card
// and when it opened; its result is its last row. Read-only and local: pools are only grouped by, never returned.

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
/**
 * A position is closed once a refresh ran this long after its last row without logging it (an open position
 * is logged at least every 5 minutes).
 */
export const GONE_AFTER_MS = 10 * MIN;
/** A gap this long between refreshes means the app was off: a position that vanished across it closed unseen. */
export const OFF_GAP_MS = 30 * MIN;

/** Sorted distinct times of the given rows. */
function aliveTimes(rows) {
  return [...new Set(rows.map((r) => r.t).filter((t) => typeof t === 'number'))].sort((a, b) => a - b);
}

/** First index in sorted `xs` with xs[i] > x. */
function after(xs, x) {
  let lo = 0, hi = xs.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (xs[mid] > x) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

/**
 * Positions from the log: size (SOL), opened, last seen, net SOL, and its state: 'open' (still being logged,
 * or no refresh since), 'closed' (a refresh ran without it while the app was on), or 'unseen' (it vanished while
 * the app was off, so its last row may not be its final result). `overlapped`: another position was open at
 * some point during this one.
 */
export function positionsOf(rows) {
  const by = new Map();
  for (const r of rows) {
    if (r.heartbeat || !r.pool || !r.since || typeof r.pnlSol !== 'number') continue;
    const k = `${r.pool}|${r.card ?? ''}|${r.since}`;
    const p = by.get(k);
    if (!p) by.set(k, { last: r, rows: [r] });
    else {
      p.rows.push(r);
      if (r.t > p.last.t) p.last = r;
    }
  }
  // Heartbeats mark clean refreshes. Position rows stand in only before the first heartbeat (older logs): a row
  // from a wallet that loaded doesn't show that another wallet's read worked.
  const firstBeat = rows.reduce((m, r) => (r.heartbeat && r.t < m ? r.t : m), Infinity);
  const alive = aliveTimes(rows.filter((r) => r.heartbeat || (r.pool && r.t < firstBeat)));
  const out = [];
  for (const { last, rows: rs } of by.values()) {
    // Size from the row furthest from 0 % (pnlSol / pnlPct is noisy near 0, and undefined at 0).
    const steady = rs.filter((r) => typeof r.pnlPct === 'number' && r.pnlPct !== 0).sort((a, b) => Math.abs(b.pnlPct) - Math.abs(a.pnlPct))[0];
    const size = steady ? Math.abs(steady.pnlSol / (steady.pnlPct / 100)) : undefined;
    // The first refresh far enough after the last row to have logged it, had it still been open.
    let i = after(alive, last.t);
    let state = 'open';
    let prev = last.t;
    for (; i < alive.length; i++) {
      if (alive[i] - prev > OFF_GAP_MS) {
        state = 'unseen';
        break;
      }
      if (alive[i] - last.t >= GONE_AFTER_MS) {
        state = 'closed';
        break;
      }
      prev = alive[i];
    }
    out.push({ opened: last.since, seen: last.t, netSol: last.pnlSol, sizeSol: size, state });
  }
  for (const p of out) p.overlapped = out.some((q) => q !== p && q.opened < p.seen && q.seen > p.opened);
  return out;
}

export const SIZE_BANDS = [
  { id: 'under 2 SOL', max: 2 },
  { id: '2-10 SOL', max: 10 },
  { id: '10+ SOL', max: Infinity },
];

/** Net SOL, SOL-days in pools and the rate for a set of closed positions (the rate over sized ones only). */
function sum(ps) {
  const netSol = ps.reduce((s, p) => s + p.netSol, 0);
  const sized = ps.filter((p) => p.sizeSol !== undefined);
  const sizedNet = sized.reduce((s, p) => s + p.netSol, 0);
  const solDays = sized.reduce((s, p) => s + p.sizeSol * Math.max(p.seen - p.opened, HOUR / 4) / DAY, 0);
  const winners = ps.filter((p) => p.netSol > 0).length;
  return { n: ps.length, netSol: round(netSol, 3), winners, solDays: round(solDays, 2), pctPerDay: solDays > 0 ? round((sizedNet / solDays) * 100, 2) : undefined };
}

const round = (x, d) => Math.round(x * 10 ** d) / 10 ** d;

/**
 * The rate over the last `days` days (positions closed in that window): overall, by size and by whether
 * another position was open at the same time. `perDay` is net SOL per calendar day since the log's first row
 * in the window (at most `days`); `pctPerDay` is net SOL per SOL-day actually in pools (what compounding needs,
 * before idle time). `unseen` counts positions left out because they closed while the app was off; `unsized`
 * those in `n` whose size couldn't be told (left out of the per-SOL-day rate and the size bands).
 */
export function dailyRate(rows, { now = Date.now(), days = 7 } = {}) {
  const from = now - days * DAY;
  const inWindow = positionsOf(rows).filter((p) => p.seen >= from && p.seen <= now);
  const closed = inWindow.filter((p) => p.state === 'closed');
  const all = sum(closed);
  const firstT = rows.reduce((m, r) => (typeof r.t === 'number' && r.t >= from && r.t < m ? r.t : m), Infinity);
  const spanDays = Number.isFinite(firstT) ? Math.max((now - firstT) / DAY, 1) : days;
  return {
    days,
    lastLogAt: rows.reduce((m, r) => Math.max(m, r.t ?? 0), 0) || undefined,
    ...all,
    perDay: round(all.netSol / Math.min(days, spanDays), 3),
    unseen: inWindow.filter((p) => p.state === 'unseen').length,
    unsized: closed.filter((p) => p.sizeSol === undefined).length,
    bySize: SIZE_BANDS.map((b, i) => ({ band: b.id, ...sum(closed.filter((p) => p.sizeSol !== undefined && p.sizeSol >= (SIZE_BANDS[i - 1]?.max ?? 0) && p.sizeSol < b.max)) })),
    alone: sum(closed.filter((p) => !p.overlapped)),
    alongside: sum(closed.filter((p) => p.overlapped)),
  };
}
