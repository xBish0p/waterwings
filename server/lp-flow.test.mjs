import { test } from 'node:test';
import assert from 'node:assert/strict';
import { base58, createLpFlow, diff, liquidity } from './lp-flow.mjs';

test('base58 keeps leading zeros', () => {
  assert.equal(base58(Uint8Array.from([0, 0, 1])), '112');
  assert.equal(base58(Uint8Array.from([0x75, 0xb0, 0xd4, 0xc7, 0xf5, 0xb4, 0x85, 0xb6])), 'LgkNAEYaVX3');
});

test('liquidity at bin prices takes your share out, and a swap inside a bin changes nothing', () => {
  const bins = new Map([[0, { x: 5_000_000_000n, y: 5_000_000_000n, supply: 1000n }]]);
  const swapped = new Map([[0, { x: 2_000_000_000n, y: 8_000_000_000n, supply: 1000n }]]);
  const mine = [{ lower: 0, shares: [250n] }];
  assert.deepEqual(liquidity(bins, mine, 100, true), { otherSol: 7.5, ownSol: 2.5 });
  assert.deepEqual(liquidity(swapped, mine, 100, true), { otherSol: 7.5, ownSol: 2.5 });
});

test('diff lists opened and closed positions with their owners', () => {
  const d = diff(new Map([['p1', 'a'], ['p2', 'b']]), new Map([['p2', 'b'], ['p3', 'c']]));
  assert.deepEqual(d, { opened: [['p3', 'c']], closed: [['p1', 'a']] });
});

test('polls the pools it was asked for, leaves your positions out, and stops when the app goes quiet', async () => {
  let t = 1_000_000;
  const owner = Buffer.alloc(32, 7).toString('base64');
  const mineOwner = base58(Buffer.alloc(32, 9));
  const mineData = Buffer.alloc(32, 9).toString('base64');
  let positions = [{ pubkey: 'p1', account: { data: [owner, 'base64'] } }, { pubkey: 'm1', account: { data: [mineData, 'base64'] } }];
  const calls = [];
  const fetch = async (_url, req) => {
    const b = JSON.parse(req.body);
    calls.push(b.method);
    const result = b.method === 'getMultipleAccounts' ? { value: [null] } : b.params[1].dataSlice ? positions : [];
    return { ok: true, json: async () => ({ result }) };
  };
  const f = createLpFlow({ fetch, now: () => t, log: () => {} });
  assert.deepEqual(f.track({ pools: [{ pool: 'pool1', binStep: 100, solIsY: true }], own: [mineOwner] }), ['pool1']);
  await f.poll();
  t += 60_000;
  positions = [...positions, { pubkey: 'p2', account: { data: [owner, 'base64'] } }];
  await f.poll();
  const r = f.read().pools.pool1;
  assert.equal(r.length, 2);
  assert.equal(r[0].positions, 1);
  assert.deepEqual(r[1].opened, [['p2', base58(Buffer.alloc(32, 7))]]);
  assert.equal(r[1].ownUnread, 1);
  assert.equal(f.read(r[0].t).pools.pool1.length, 1);
  // Quiet for over 10 minutes: no more reads.
  t += 11 * 60_000;
  const before = calls.length;
  await f.poll();
  assert.equal(calls.length, before);
  assert.deepEqual(f.read().pools, {});
});
