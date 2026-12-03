import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dailyRate, positionsOf } from './daily-rate.mjs';

const H = 3_600_000;
const NOW = 1_800_000_000_000;
// Made-up pools, never real addresses. pnlPct with pnlSol gives the size: 0.1 SOL at 10% is 1 SOL.
const row = (pool, since, t, pnlSol, pnlPct) => ({ pool, since, t, pnlSol, pnlPct });

test('a position is its pool and open time; its result is its last row; closed once unseen for 30 min', () => {
  const rows = [row('PoolA', NOW - 10 * H, NOW - 9 * H, 0.05, 5), row('PoolA', NOW - 10 * H, NOW - 8 * H, 0.1, 10), row('PoolB', NOW - H, NOW, -0.5, -5)];
  const ps = positionsOf(rows);
  assert.equal(ps.length, 2);
  const a = ps.find((p) => p.netSol === 0.1);
  assert.equal(a.sizeSol, 1);
  assert.equal(a.closed, true);
  assert.equal(ps.find((p) => p.netSol === -0.5).closed, false);
});

test('rate over the window: net per day, per SOL-day, by size, alone vs alongside', () => {
  const rows = [
    // 1 SOL for 12 h, +0.1 SOL: alone.
    row('PoolA', NOW - 50 * H, NOW - 38 * H, 0.1, 10),
    // 20 SOL for 24 h, -0.4 SOL; 5 SOL for 6 h inside it, +0.25 SOL: those two overlap.
    row('PoolB', NOW - 30 * H, NOW - 6 * H, -0.4, -2),
    row('PoolC', NOW - 20 * H, NOW - 14 * H, 0.25, 5),
    // Still open (seen now): not counted.
    row('PoolD', NOW - H, NOW, 1, 50),
    // Closed before the window: not counted.
    row('PoolE', NOW - 30 * 24 * H, NOW - 29 * 24 * H, 5, 50),
  ];
  const r = dailyRate(rows, { now: NOW, days: 7 });
  assert.equal(r.n, 3);
  assert.equal(r.netSol, -0.05);
  assert.equal(r.winners, 2);
  // SOL-days: 1×0.5 + 20×1 + 5×0.25 = 21.75
  assert.equal(r.solDays, 21.75);
  assert.equal(r.pctPerDay, -0.23);
  assert.equal(r.perDay, -0.007);
  assert.deepEqual(r.bySize.map((b) => [b.band, b.n, b.netSol]), [['under 2 SOL', 1, 0.1], ['2-10 SOL', 1, 0.25], ['10+ SOL', 1, -0.4]]);
  assert.deepEqual([r.alone.n, r.alone.netSol, r.alongside.n, r.alongside.netSol], [1, 0.1, 2, -0.15]);
});

test('an empty log gives zeros, not errors', () => {
  const r = dailyRate([], { now: NOW });
  assert.equal(r.n, 0);
  assert.equal(r.pctPerDay, undefined);
  assert.equal(r.lastLogAt, undefined);
});
