// Your real rate, from the position log (data/position-log.jsonl: one row per open position per refresh,
// with its PnL in SOL, fee-inclusive). A position is its pool plus when it opened; its result is its last row.
// Read-only and local: pools are only grouped by, never returned.

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** A position is taken as closed once it hasn't been seen for this long while the log carried on. */
export const CLOSED_AFTER_MS = 30 * 60_000;

/** Positions from the log: size (SOL), opened, last seen, net SOL, and whether another overlapped it. */
export function positionsOf(rows) {
  const by = new Map();
  for (const r of rows) {
    if (!r.pool || !r.since || typeof r.pnlSol !== 'number') continue;
    const k = `${r.pool}|${r.since}`;
    const p = by.get(k);
    if (!p || r.t > p.last.t) by.set(k, { first: p?.first ?? r, last: r });
    else if (r.t < p.first.t) p.first = r;
  }
  const newest = rows.reduce((m, r) => Math.max(m, r.t ?? 0), 0);
  const out = [];
  for (const { last } of by.values()) {
    const size = last.pnlPct ? Math.abs(last.pnlSol / (last.pnlPct / 100)) : undefined;
    out.push({ opened: last.since, seen: last.t, netSol: last.pnlSol, sizeSol: size, closed: newest - last.t >= CLOSED_AFTER_MS });
  }
  // Overlap: another position open at some point during this one.
  for (const p of out) p.overlapped = out.some((q) => q !== p && q.opened < p.seen && q.seen > p.opened);
  return out;
}

export const SIZE_BANDS = [
  { id: 'under 2 SOL', max: 2 },
  { id: '2-10 SOL', max: 10 },
  { id: '10+ SOL', max: Infinity },
];

/** Net SOL, SOL-days in pools and the rate for a set of closed positions. */
function sum(ps) {
  const netSol = ps.reduce((s, p) => s + p.netSol, 0);
  const solDays = ps.reduce((s, p) => s + (p.sizeSol ?? 0) * Math.max(p.seen - p.opened, HOUR / 4) / DAY, 0);
  const winners = ps.filter((p) => p.netSol > 0).length;
  return { n: ps.length, netSol: round(netSol, 3), winners, solDays: round(solDays, 2), pctPerDay: solDays > 0 ? round((netSol / solDays) * 100, 2) : undefined };
}

const round = (x, d) => Math.round(x * 10 ** d) / 10 ** d;

/**
 * The rate over the last `days` days (positions closed in that window): overall, by size and by whether
 * another position was open at the same time. `perDay` is net SOL per calendar day; `pctPerDay` is net SOL
 * per SOL-day actually in pools (what compounding needs, before idle time).
 */
export function dailyRate(rows, { now = Date.now(), days = 7 } = {}) {
  const from = now - days * DAY;
  const closed = positionsOf(rows).filter((p) => p.closed && p.seen >= from && p.seen <= now);
  const all = sum(closed);
  return {
    days,
    lastLogAt: rows.reduce((m, r) => Math.max(m, r.t ?? 0), 0) || undefined,
    ...all,
    perDay: round(all.netSol / days, 3),
    bySize: SIZE_BANDS.map((b, i) => ({ band: b.id, ...sum(closed.filter((p) => p.sizeSol !== undefined && p.sizeSol >= (SIZE_BANDS[i - 1]?.max ?? 0) && p.sizeSol < b.max)) })),
    alone: sum(closed.filter((p) => !p.overlapped)),
    alongside: sum(closed.filter((p) => p.overlapped)),
  };
}
