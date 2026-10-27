import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GtProxy, allowedPath, retryAfterMs, ttlFor } from './gt-proxy.mjs';

const POOL = 'BHUK9DCiq7WrwUwtb5THMvw4LDYmwH823cV2gcJw949k';
const ok = (body) => ({ status: 200, ok: true, headers: new Map(), json: async () => body });

function fake(responses) {
  let t = 0;
  const calls = [];
  const proxy = new GtProxy({
    now: () => t,
    sleep: async (ms) => void (t += ms),
    fetchFn: async (url) => {
      calls.push(url);
      return responses.shift() ?? ok({ n: calls.length });
    },
  });
  return { proxy, calls, advance: (ms) => (t += ms) };
}

test('forwards only Solana pool and token candle paths', () => {
  assert.ok(allowedPath(`pools/${POOL}/ohlcv/minute`));
  assert.ok(allowedPath(`tokens/${POOL}/pools`));
  assert.ok(!allowedPath('pools/../../etc'));
  assert.ok(!allowedPath(`pools/${POOL}/trades`));
});

test('caches answers per URL and shares a request in flight', async () => {
  const { proxy, calls } = fake([]);
  const [a, b] = await Promise.all([proxy.get(`pools/${POOL}/ohlcv/minute`, 'aggregate=1&limit=360'), proxy.get(`pools/${POOL}/ohlcv/minute`, 'aggregate=1&limit=360')]);
  assert.equal(a.status, 200);
  assert.deepEqual(a, b);
  await proxy.get(`pools/${POOL}/ohlcv/minute`, 'aggregate=1&limit=360');
  assert.equal(calls.length, 1);
  assert.equal(ttlFor('x/ohlcv/hour?aggregate=1'), 30 * 60_000);
});

test('pauses everyone after a 429, honouring Retry-After', async () => {
  const limited = { status: 429, ok: false, headers: new Map([['retry-after', '45']]), json: async () => ({}) };
  const { proxy, calls, advance } = fake([limited]);
  const r = await proxy.get(`pools/${POOL}/ohlcv/hour`, 'aggregate=1');
  assert.equal(r.status, 429);
  assert.equal(r.retryAfterMs, 45_000);
  // During the pause nothing is sent: the caller gets 429 at once and uses Meteora.
  const again = await proxy.get(`pools/${POOL}/ohlcv/minute`, 'aggregate=5');
  assert.equal(again.status, 429);
  assert.equal(calls.length, 1);
  advance(46_000);
  assert.equal((await proxy.get(`pools/${POOL}/ohlcv/minute`, 'aggregate=5')).status, 200);
  assert.equal(retryAfterMs('2'), 2000);
});

test('keeps to the per-minute budget, answering busy rather than holding a request', async () => {
  const { proxy, calls } = fake([]);
  proxy.perMinute = 2;
  const r = [];
  for (const i of [1, 2, 3]) r.push(await proxy.get(`pools/${POOL}/ohlcv/minute`, `aggregate=1&limit=${i}`));
  assert.deepEqual(r.map((x) => x.status), [200, 200, 429]);
  assert.equal(r[2].body.error, 'busy');
  assert.equal(calls.length, 2);
});
