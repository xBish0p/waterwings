import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildActivity } from './activity.mjs';

const M = 60_000;
const log = [
  { t: 0, pool: 'P', verdict: 'Hold', live: 'Stay', pnlPct: 0 },
  { t: 3 * M, pool: 'P', verdict: 'Hold', live: 'Stay', pnlPct: 1 },
  { t: 6 * M, pool: 'P', verdict: 'Watch', live: 'Stay', pnlPct: -2 },
  { t: 9 * M, pool: 'P', verdict: 'Watch', live: 'Close soon', pnlPct: -4 },
  { t: 9 * M, pool: 'Q', verdict: 'Close', live: 'Close', pnlPct: -9 },
  { t: 12 * M, pool: 'P', card: 'c2', verdict: 'Close', live: 'Close', pnlPct: -8 },
];
const alerts = [
  { t: 7 * M, pool: 'P', kind: 'watch', title: 'Watch: ABC-SOL', body: 'Volume fading.' },
  { t: 8 * M, pool: 'Q', kind: 'close', title: 'Close: XYZ-SOL', body: '' },
  { t: -5 * M, pool: 'P', kind: 'close', title: 'Old', body: '' },
];

test('lists alerts and verdict and live-call changes for one position since it opened, newest first, with PnL then', () => {
  const a = buildActivity({ positionLog: log, alerts }, { pool: 'P', card: '', since: 0 });
  assert.deepEqual(
    a.map((e) => [e.t / M, e.kind, e.text, e.pnlPct]),
    [
      [9, 'live', 'Live call Stay → Close soon', -4],
      [7, 'alert', 'Watch: ABC-SOL: Volume fading.', -2],
      [6, 'verdict', 'Hold → Watch', -2],
      [0, 'seen', 'First seen by the app: Hold · live Stay', 0],
    ],
  );
});

test("keeps other pools, other cards in the same pool and anything before the open out", () => {
  const a = buildActivity({ positionLog: log, alerts }, { pool: 'P', card: 'c2', since: 0 });
  assert.deepEqual(a.map((e) => e.kind), ['seen', 'alert']);
  assert.equal(buildActivity({ positionLog: log, alerts }, { pool: 'P', card: '', since: 0, max: 2 }).length, 2);
});
