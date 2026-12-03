import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dailyRate, positionsOf } from './daily-rate.mjs';

const M = 60_000;
const H = 60 * M;
const NOW = 1_800_000_000_000;
// Made-up pools, never real addresses. pnlPct with pnlSol gives the size: 0.1 SOL at 10% is 1 SOL.
const row = (pool, since, t, pnlSol, pnlPct, card) => ({ pool, since, t, pnlSol, pnlPct, card });
/** Heartbeats every 5 minutes from `a` to `b` (the app on and refreshing cleanly). */
const beats = (a, b) => Array.from({ length: Math.floor((b - a) / (5 * M)) + 1 }, (_, i) => ({ heartbeat: true, t: a + i * 5 * M, open: 0 }));

test('a position is its pool, card and open time; its result is its last row; closed once a refresh runs without it', () => {
  const rows = [row('PoolA', NOW - 10 * H, NOW - 9 * H, 0.05, 5), row('PoolA', NOW - 10 * H, NOW - 8 * H, 0.1, 10), row('PoolB', NOW - H, NOW, -0.5, -5), ...beats(NOW - 10 * H, NOW)];
  const ps = positionsOf(rows);
  assert.equal(ps.length, 2);
  const a = ps.find((p) => p.netSol === 0.1);
  assert.equal(a.sizeSol, 1);
  assert.equal(a.state, 'closed');
  assert.equal(ps.find((p) => p.netSol === -0.5).state, 'open');
});

test('the last position closes even with nothing else open, once a heartbeat comes 10 min after it', () => {
  const rows = [row('PoolA', NOW - 2 * H, NOW - H, 0.1, 10), ...beats(NOW - 2 * H, NOW - H + 5 * M)];
  assert.equal(positionsOf(rows)[0].state, 'open');
  assert.equal(positionsOf([...rows, { heartbeat: true, t: NOW - H + 10 * M }])[0].state, 'closed');
});

test('a position that vanished while the app was off is unseen, not closed at a stale PnL', () => {
  // Last row, then nothing for 5 hours, then the app back without it.
  const rows = [row('PoolA', NOW - 6 * H, NOW - 5 * H, 0.1, 10), ...beats(NOW - 6 * H, NOW - 5 * H), ...beats(NOW - H, NOW)];
  assert.equal(positionsOf(rows)[0].state, 'unseen');
  const r = dailyRate(rows, { now: NOW });
  assert.equal(r.n, 0);
  assert.equal(r.unseen, 1);
});

test("another wallet's rows don't close a position whose wallet couldn't be read (no heartbeat then)", () => {
  // Heartbeats stop after A's last row (wallet A unreadable from then); B keeps logging; A's position isn't closed by B's rows.
  const rows = [row('PoolA', NOW - 2 * H, NOW - H, 0.1, 10), ...beats(NOW - 2 * H, NOW - H)];
  for (let t = NOW - 2 * H; t <= NOW; t += 5 * M) rows.push(row('PoolB', NOW - 2 * H, t, 0.2, 5));
  assert.equal(positionsOf(rows).find((p) => p.netSol === 0.1).state, 'open');
  // Older logs with no heartbeats at all still use position rows.
  const old = rows.filter((r) => !r.heartbeat);
  assert.equal(positionsOf(old).find((p) => p.netSol === 0.1).state, 'closed');
});

test('two cards in the same pool opened at the same time stay apart', () => {
  const rows = [row('PoolA', NOW - 2 * H, NOW - H, 0.1, 10, 'a'), row('PoolA', NOW - 2 * H, NOW - H, 0.3, 10, 'b'), ...beats(NOW - 2 * H, NOW)];
  assert.equal(positionsOf(rows).length, 2);
});

test('size comes from the row furthest from 0 %; a position never off 0 % has no size and stays out of the rate', () => {
  const rows = [
    row('PoolA', NOW - 3 * H, NOW - 2.5 * H, 0.0001, 0.01), // 0.01% would give 1 SOL; noisy
    row('PoolA', NOW - 3 * H, NOW - 2 * H, 0.2, 10), // 2 SOL
    row('PoolB', NOW - 3 * H, NOW - 2 * H, 0, 0),
    ...beats(NOW - 3 * H, NOW),
  ];
  const ps = positionsOf(rows);
  assert.equal(ps.find((p) => p.netSol === 0.2).sizeSol, 2);
  assert.equal(ps.find((p) => p.netSol === 0).sizeSol, undefined);
  const r = dailyRate(rows, { now: NOW });
  assert.equal(r.n, 2);
  assert.equal(r.unsized, 1);
  // 0.2 SOL on 2 SOL for 1 h: 2 SOL × 1/24 day = 0.08 SOL-days → 0.2 / 0.0833 = 240 %.
  assert.equal(r.pctPerDay, 240);
  assert.deepEqual(r.bySize.map((b) => b.n), [0, 1, 0]);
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
    ...beats(NOW - 7 * 24 * H, NOW),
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

test('per day counts only the days the log covers in the window', () => {
  const rows = [row('PoolA', NOW - 3 * 24 * H, NOW - 2 * 24 * H, 0.3, 10), ...beats(NOW - 3 * 24 * H, NOW - 2 * 24 * H + 15 * M)];
  // 3 days of log in a 7-day window: 0.3 / 3.
  assert.equal(dailyRate(rows, { now: NOW, days: 7 }).perDay, 0.1);
});

test('an empty log gives zeros, not errors', () => {
  const r = dailyRate([], { now: NOW });
  assert.equal(r.n, 0);
  assert.equal(r.pctPerDay, undefined);
  assert.equal(r.lastLogAt, undefined);
});
