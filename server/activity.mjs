// A position's activity for its card: alerts, verdict and live-call changes since it opened, each with
// the PnL at that moment, newest first. Built from the logs already in data/ (position-log, alerts-log).
// Read-only; pool addresses only filter, nothing is sent anywhere.

/** Events for one pool (and card) since `since` (epoch ms), newest first, at most `max`. */
export function buildActivity({ positionLog = [], alerts = [] }, { pool, card, since = 0, max = 200 }) {
  const rows = positionLog.filter((r) => r.pool === pool && (card === undefined || (r.card ?? '') === card) && r.t >= since).sort((a, b) => a.t - b.t);
  const pnlAt = (t) => {
    let best;
    for (const r of rows) {
      if (r.t > t + 60_000) break;
      best = r;
    }
    return best?.pnlPct;
  };
  const out = [];
  let verdict, live;
  for (const r of rows) {
    if (r.verdict && r.verdict !== verdict) {
      if (verdict !== undefined) out.push({ t: r.t, kind: 'verdict', level: r.verdict, text: `${verdict} → ${r.verdict}`, pnlPct: r.pnlPct });
      verdict = r.verdict;
    }
    if (r.live && r.live !== live) {
      if (live !== undefined) out.push({ t: r.t, kind: 'live', level: r.live, text: `Live call ${live} → ${r.live}`, pnlPct: r.pnlPct });
      live = r.live;
    }
  }
  if (rows[0]) out.push({ t: rows[0].t, kind: 'seen', level: rows[0].verdict, text: `First seen by the app: ${rows[0].verdict ?? ''}${rows[0].live ? ` · live ${rows[0].live}` : ''}`.trim(), pnlPct: rows[0].pnlPct });
  for (const a of alerts) {
    if (a.pool !== pool || a.t < since) continue;
    out.push({ t: a.t, kind: 'alert', level: a.kind, text: `${a.title}${a.body ? `: ${a.body}` : ''}`, pnlPct: pnlAt(a.t) });
  }
  return out.sort((a, b) => b.t - a.t).slice(0, max);
}
