import { test } from 'node:test';
import assert from 'node:assert/strict';
import { alertName, buildHistory, markOf } from './history.mjs';

// Made-up tokens and pools, never real addresses.
const H = 3_600_000;
const NOW = 1_800_000_000_000;
const check = (id, t, quick, hold, extra = {}) => ({ id: `pool-check:PoolX${id}:${t}`, kind: 'check', t, pool: `PoolX${id}`, symbol: `TOK${id}-SOL`, calls: { quick, hold }, label: 'Likely', handScore: 70, reasons: ['r'], plan: { depositSol: 1, bins: 69, shape: 'Spot', binStep: 100 }, ...extra });
const out = (c, h, netPct, basis = 'net') => ({ id: c.id, h, netPct, basis });
const data = () => {
  const c1 = check(1, NOW - 10 * H, 'Go', 'Go', { plan: { source: 'ting', ting: { call: true } } });
  const c2 = check(2, NOW - 5 * H, 'Caution', 'Skip');
  const c3 = check(3, NOW - H, 'Go', 'Go', { plan: { source: 'smartlp' } });
  return {
    predictions: [c1, c2, c3, { id: 'position-x', kind: 'position', t: NOW }],
    outcomes: [out(c1, 30, 0.5), out(c1, 240, 3), out(c1, 240, 9, 'price'), out(c1, 1440, -2), out(c2, 30, -1), out(c2, 240, 2), out(c3, 30, -0.4)],
    ting: [
      { id: 11, t: NOW - 11 * H, text: '🔥 TOK1 (TOK1)\nMCap $1.2M · 5m Vol $40K · Fees 12 SOL' },
      { id: 12, t: NOW - 2 * H, text: 'LP Army call\nTOK9 (TOK9)\nage 3h' },
    ],
    smartlp: [{ id: 21, t: NOW - 3 * H, text: 'Smart LP alert · TOK3\nbin step 100 · fee 2%\n3 proven wallets' }, { id: 22, t: NOW - 3 * H, text: 'just chat' }],
    alertsLog: [{ id: 'a1', t: NOW - 4 * H, kind: 'close', title: 'Close TOK1-SOL', body: 'b', pool: 'PoolX1' }],
  };
};

test('one list, newest first: alerts, checks with outcomes, position alerts; chat in the Smart LP topic left out', () => {
  const r = buildHistory(data());
  assert.deepEqual(r.rows.map((x) => `${x.type}:${x.source}`), ['check:smartlp', 'alert:call', 'alert:smartlp', 'position:position', 'check:you', 'check:call', 'alert:ting']);
  assert.equal(r.total, 7);
  assert.equal(r.more, false);
  const c1 = r.rows.find((x) => x.name === 'TOK1-SOL');
  // Net basis wins over price-only at the same horizon.
  assert.deepEqual(c1.marks, { m30: { netPct: 0.5, priceOnly: undefined }, h4: { netPct: 3, priceOnly: undefined }, h24: { netPct: -2, priceOnly: undefined } });
  assert.equal(c1.quickMark, '✓');
  assert.equal(c1.holdMark, '✓');
  const c2 = r.rows.find((x) => x.name === 'TOK2-SOL');
  assert.equal(c2.quickMark, '✓'); // Wait, -1 %: right
  assert.equal(c2.holdMark, '✗'); // Don't open, +2 %: wrong
  assert.equal(r.rows.find((x) => x.name === 'TOK3-SOL').holdMark, '~');
  assert.equal(r.rows.find((x) => x.source === 'call').name, 'TOK9 (TOK9)');
  assert.equal(r.rows.find((x) => x.type === 'alert' && x.source === 'ting').fields.feesSol, 12);
});

test('filters: time, source, call, outcome and token search; the summary covers all matches', () => {
  const d = data();
  assert.equal(buildHistory(d, { from: NOW - 4.5 * H }).total, 4);
  assert.deepEqual(buildHistory(d, { sources: ['you', 'position'] }).rows.map((x) => x.type), ['position', 'check']);
  assert.equal(buildHistory(d, { call: 'Skip' }).total, 1);
  assert.deepEqual(buildHistory(d, { outcome: 'wrong' }).rows.map((x) => x.name), ['TOK2-SOL']);
  assert.equal(buildHistory(d, { q: 'tok1' }).total, 3);
  const s = buildHistory(d).summary;
  assert.deepEqual(s, { alerts: 3, checks: 3, fromAlerts: 2, quickOpens: 2, quickJudged: 2, quickRight: 1, holdOpens: 2, holdJudged: 1, holdRight: 1, holdMedianNetPct: 3, holdMedianOf: 1, priceOnly: 0, position: 1 });
});

test("a price-only result shows but isn't judged or in the median; a gone `before` gives an empty page", () => {
  const d = data();
  const c4 = check(4, NOW - 30 * H, 'Go', 'Go', { plan: undefined });
  d.predictions.push(c4);
  d.outcomes.push(out(c4, 240, -3, 'price'));
  const r = buildHistory(d);
  const row = r.rows.find((x) => x.name === 'TOK4-SOL');
  assert.deepEqual(row.marks.h4, { netPct: -3, priceOnly: true });
  assert.equal(row.holdMark, '~');
  assert.equal(row.plan, undefined);
  assert.equal(r.summary.priceOnly, 1);
  assert.equal(r.summary.holdMedianNetPct, 3);
  assert.equal(r.summary.holdMedianOf, 1);
  assert.deepEqual(buildHistory(d, { before: 'gone' }).rows, []);
});

test('paging: a page, then the rows after its last id', () => {
  const d = data();
  const p1 = buildHistory(d, { limit: 3 });
  assert.equal(p1.rows.length, 3);
  assert.equal(p1.more, true);
  const p2 = buildHistory(d, { limit: 3, before: p1.rows.at(-1).id });
  assert.equal(p2.rows[0].id, buildHistory(d).rows[3].id);
  assert.equal(buildHistory(d, { limit: 3, before: p2.rows.at(-1).id }).more, false);
});

test('marks and names', () => {
  assert.equal(markOf('Caution', 1.5), '✗');
  assert.equal(markOf('Go', undefined), '~');
  assert.deepEqual(alertName('🧪 ABC (ABC)\nMCap $1M'), { name: 'ABC (ABC)', call: false });
  assert.equal(buildHistory({}).total, 0);
});
