// History (Pool check tab): alerts in, every Pool check with how it turned out, and the alerts on your own
// positions, as one list, newest first, one page at a time. Built from the logs already in data/
// (ting-alerts, smartlp-alerts, predictions, outcomes, alerts-log). Read-only and local.

import { parseFields } from './ting-parse.mjs';
import { parseSmartLp } from './smartlp-parse.mjs';

export const PAGE = 100;
/** Horizons a check's outcome is shown at, in minutes (outcomes are logged at these, among others). */
export const MARKS = [
  { id: 'm30', min: 30 },
  { id: 'h4', min: 240 },
  { id: 'h24', min: 1440 },
];

/** A Ting alert's token line: the line ending in "(…)", after the LP Army header on a call (as ting-fields.ts). */
export function alertName(text) {
  const lines = String(text ?? '').split('\n').map((l) => l.trim()).filter(Boolean);
  const call = /LP Army/i.test(lines[0] ?? '');
  const token = lines.find((l, k) => (!call || k > 0) && /\([^()]+\)\s*$/.test(l)) ?? lines[call ? 1 : 0] ?? '';
  return { name: token.replace(/^\p{Extended_Pictographic}️?\s*/u, ''), call };
}

/**
 * Right or wrong on the fee-inclusive net % at a horizon, as the Hold mark (poolcheck.ts markHold): Open is
 * right if it made money, Don't open if it would have lost, Wait unless it would have made more than 1 %.
 * No TP/SL here (the app's Quick mark also counts those), so a Quick mark can differ from the sidebar's.
 */
export function markOf(call, netPct) {
  if (netPct === undefined || !call) return '~';
  if (call === 'Go') return netPct > 0 ? '✓' : '✗';
  if (call === 'Skip') return netPct < 0 ? '✓' : '✗';
  return netPct > 1 ? '✗' : '✓';
}

/** Where a check came from: the alert that started it, or you. */
function originOf(p) {
  const plan = p.plan ?? {};
  if (plan.source === 'smartlp') return 'smartlp';
  if (plan.source === 'ting') return plan.ting?.call ? 'call' : 'ting';
  return 'you';
}

const round = (x, d = 2) => (x === undefined ? undefined : Math.round(x * 10 ** d) / 10 ** d);

/** Net % per check id and horizon (net basis over price-only; `priceOnly` when only price was logged). */
function outcomeIndex(outcomes, ids) {
  const want = new Set(MARKS.map((m) => m.min));
  const by = new Map();
  for (const o of outcomes) {
    if (!want.has(o.h)) continue;
    // An outcome's id is its check's id.
    const pid = o.id;
    if (!ids.has(pid)) continue;
    let m = by.get(pid);
    if (!m) by.set(pid, (m = new Map()));
    const prev = m.get(o.h);
    if (prev && prev.basis === 'net' && o.basis !== 'net') continue;
    m.set(o.h, { netPct: o.netPct ?? o.returnPct, basis: o.basis });
  }
  return by;
}

function checkRow(p, outs) {
  const q = p.calls?.quick;
  const h = p.calls?.hold;
  const marks = {};
  for (const m of MARKS) {
    const o = outs?.get(m.min);
    marks[m.id] = o ? { netPct: round(o.netPct), priceOnly: o.basis === 'price' || undefined } : undefined;
  }
  // A price-only result leaves fees out, so it isn't judged (it shows, flagged, but marks stay pending).
  const net = (m) => (m && !m.priceOnly ? m.netPct : undefined);
  const plan = p.plan;
  return {
    type: 'check',
    id: p.id,
    t: p.t,
    source: originOf(p),
    name: p.symbol,
    pool: p.pool,
    mint: p.mint,
    quick: q,
    hold: h,
    label: p.label,
    score: p.handScore,
    reasons: p.reasons ?? [],
    plan: plan ? { depositSol: plan.depositSol, bins: plan.bins, shape: plan.shape, binStep: plan.binStep, tpPct: plan.tpPct, slPct: plan.slPct } : undefined,
    marks,
    quickMark: markOf(q, net(marks.m30)),
    holdMark: markOf(h, net(marks.h4)),
  };
}

function alertRow(a, source) {
  if (source === 'smartlp') {
    const s = parseSmartLp(a.text);
    return { type: 'alert', id: `smartlp:${a.id}`, t: a.t, source, name: s?.name ?? 'Smart LP', smart: s ? { binStep: s.binStep, feePct: s.feePct, side: s.side, walletCount: s.walletCount } : undefined, text: a.text };
  }
  const n = alertName(a.text);
  return { type: 'alert', id: `ting:${a.id}`, t: a.t, source: n.call ? 'call' : 'ting', name: n.name, fields: parseFields(a.text), text: a.text };
}

function positionRow(a) {
  return { type: 'position', id: `position:${a.id}`, t: a.t, source: 'position', kind: a.kind, from: a.source, name: a.title, body: a.body, pool: a.pool };
}

/** Every row, unfiltered and newest first: built once per change of the logs (the server caches it). */
export function historyRows({ ting = [], smartlp = [], predictions = [], outcomes = [], alertsLog = [] }) {
  const ok = (r) => typeof r.t === 'number';
  const checks = predictions.filter((p) => p.kind === 'check' && ok(p));
  const outs = outcomeIndex(outcomes, new Set(checks.map((p) => p.id)));
  const rows = [
    ...ting.filter(ok).map((a) => alertRow(a, 'ting')),
    ...smartlp.filter(ok).filter((a) => parseSmartLp(a.text)).map((a) => alertRow(a, 'smartlp')),
    ...checks.map((p) => checkRow(p, outs.get(p.id))),
    ...alertsLog.filter(ok).map(positionRow),
  ];
  return rows.sort((a, b) => b.t - a.t || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
}

/**
 * One page of history from `historyRows`, newest first.
 * Filters: `from` / `to` (ms), `sources` (any of ting, call, smartlp, you, position; you = checks you ran),
 * `call` (Go / Caution / Skip, on either Quick or Hold), `outcome` (right / wrong / pending, on the Hold mark
 * at 4 h), `q` (token name, case-insensitive). Paging: `before` (the last id of the previous page),
 * `limit` (1-200). The summary covers every row that matches, not just the page.
 */
export function queryHistory(all, opts = {}) {
  const { from = 0, to = Infinity, sources, call, outcome, q, before, limit = PAGE } = opts;
  const src = sources?.length ? new Set(sources) : undefined;
  const needle = q?.trim().toLowerCase();
  const want = outcome ? { right: '✓', wrong: '✗', pending: '~' }[outcome] : undefined;
  const rows = all.filter(
    (r) =>
      r.t >= from &&
      r.t <= to &&
      (!src || src.has(r.source)) &&
      (!call || (r.type === 'check' && (r.quick === call || r.hold === call))) &&
      (!want || (r.type === 'check' && r.holdMark === want)) &&
      (!needle || String(r.name ?? '').toLowerCase().includes(needle)),
  );
  // A `before` that no longer matches (gone from the range) gives an empty page, never page 1 again.
  const at = before ? rows.findIndex((r) => r.id === before) : -1;
  if (before && at < 0) return { rows: [], total: rows.length, more: false, summary: summaryOf(rows) };
  const start = at + 1;
  const n = Math.min(200, Math.max(1, limit));
  return { rows: rows.slice(start, start + n), total: rows.length, more: start + n < rows.length, summary: summaryOf(rows) };
}

/** Both steps at once (tests, one-off reads). */
export const buildHistory = (data, opts) => queryHistory(historyRows(data), opts);

/**
 * How many alerts and checks match, and how the Open calls did: Quick Opens on the 30 min mark, Hold Opens
 * on the 4 h mark and their median net % at 4 h (fee-inclusive; price-only results are not judged and are
 * counted in `priceOnly`). Counts of judged ones always come along.
 */
export function summaryOf(rows) {
  const checks = rows.filter((r) => r.type === 'check');
  const quick = checks.filter((r) => r.quick === 'Go');
  const hold = checks.filter((r) => r.hold === 'Go');
  const qJudged = quick.filter((r) => r.quickMark !== '~');
  const hJudged = hold.filter((r) => r.holdMark !== '~');
  const nets = hold.filter((r) => !r.marks.h4?.priceOnly).map((r) => r.marks.h4?.netPct).filter((x) => x !== undefined).sort((a, b) => a - b);
  const median = nets.length ? (nets.length % 2 ? nets[(nets.length - 1) / 2] : (nets[nets.length / 2 - 1] + nets[nets.length / 2]) / 2) : undefined;
  return {
    alerts: rows.filter((r) => r.type === 'alert').length,
    checks: checks.length,
    fromAlerts: checks.filter((r) => r.source !== 'you').length,
    quickOpens: quick.length,
    quickJudged: qJudged.length,
    quickRight: qJudged.filter((r) => r.quickMark === '✓').length,
    holdOpens: hold.length,
    holdJudged: hJudged.length,
    holdRight: hJudged.filter((r) => r.holdMark === '✓').length,
    holdMedianNetPct: round(median),
    holdMedianOf: nets.length,
    priceOnly: checks.filter((r) => MARKS.some((m) => r.marks[m.id]?.priceOnly)).length,
    position: rows.filter((r) => r.type === 'position').length,
  };
}
