import { PRIORITY_HELD, PRIORITY_OPEN, PRIORITY_REST, RateGate, RateLimited } from './rate-gate';
import { geckoTtl, isGeckoLimit } from './gecko';

/** A gate on a fake clock: sleeping just moves time forward. */
function fakeGate(o: { perMinute?: number; concurrent?: number; minGapMs?: number } = {}) {
  let t = 0;
  const gate = new RateGate('Test', { perMinute: o.perMinute ?? 100, concurrent: o.concurrent ?? 1, minGapMs: o.minGapMs, pauseMs: 30_000, maxPauseMs: 120_000, now: () => t, sleep: async (ms) => void (t += ms) });
  return { gate, now: () => t };
}

describe('rate gate', () => {
  it('shares a request in flight and caches the answer', async () => {
    const { gate } = fakeGate();
    let calls = 0;
    const fn = async () => ++calls;
    const [a, b] = await Promise.all([gate.run('k', fn, { ttlMs: 60_000 }), gate.run('k', fn, { ttlMs: 60_000 })]);
    expect([a, b]).toEqual([1, 1]);
    expect(await gate.run('k', fn, { ttlMs: 60_000 })).toBe(1);
    expect(calls).toBe(1);
    expect(gate.reused).toBe(2);
  });

  it('serves held positions first, then possible Opens, then the rest', async () => {
    const { gate } = fakeGate();
    const order: string[] = [];
    let release!: () => void;
    const busy = gate.run('busy', () => new Promise<void>((ok) => (release = ok)));
    const rest = gate.run('rest', async () => void order.push('rest'), { priority: PRIORITY_REST });
    const open = gate.run('open', async () => void order.push('open'), { priority: PRIORITY_OPEN });
    const held = gate.run('held', async () => void order.push('held'), { priority: PRIORITY_HELD });
    await Promise.resolve();
    release();
    await Promise.all([busy, rest, open, held]);
    expect(order).toEqual(['held', 'open', 'rest']);
  });

  it('keeps to the per-minute budget and spreads a burst out', async () => {
    const { gate, now } = fakeGate({ perMinute: 2, concurrent: 5, minGapMs: 1000 });
    const at: number[] = [];
    await Promise.all([1, 2, 3].map((i) => gate.run(`k${i}`, async () => void at.push(now()))));
    expect(at[1] - at[0]).toBeGreaterThanOrEqual(1000);
    // The third waits for the minute window (start times are read just after each start).
    expect(at[2] - at[0]).toBeGreaterThanOrEqual(58_000);
  });

  it('pauses everyone after a rate-limit answer, longer if it repeats', async () => {
    const { gate, now } = fakeGate();
    const limited = () => Promise.reject(new Error('api.test answered 429.'));
    const isLimit = (e: unknown) => /429/.test(String((e as Error).message));
    await expectAsync(gate.run('a', limited, {}, isLimit)).toBeRejectedWithError(RateLimited);
    expect(gate.pausedUntil).toBe(30_000);
    // The next call waits out the pause instead of hitting the API during it.
    let sentAt = -1;
    await gate.run('b', async () => void (sentAt = now()));
    expect(sentAt).toBeGreaterThanOrEqual(30_000);
    await expectAsync(gate.run('c', limited, {}, isLimit)).toBeRejected();
    await expectAsync(gate.run('d', limited, {}, isLimit)).toBeRejected();
    expect(gate.pausedUntil - now()).toBeGreaterThan(30_000);
  });
});

describe('rate gate pauses', () => {
  it('fails a fail-fast call at once during a pause, so the caller can use another source', async () => {
    const { gate } = fakeGate();
    gate.trip();
    let called = false;
    await expectAsync(gate.run('x', async () => void (called = true), { failFast: true })).toBeRejectedWithError(RateLimited);
    expect(called).toBeFalse();
  });
});

describe('GeckoTerminal gate settings', () => {
  it('caches 1m candles under a minute and hourly candles for 30 minutes', () => {
    expect(geckoTtl('https://x/pools/P/ohlcv/minute?aggregate=1&limit=360')).toBe(55_000);
    expect(geckoTtl('https://x/pools/P/ohlcv/hour?aggregate=1&limit=1000')).toBe(30 * 60_000);
    expect(geckoTtl('https://x/pools/P/ohlcv/minute?aggregate=1&before_timestamp=5')).toBe(24 * 3600_000);
  });

  it('reads a CORS-blocked answer as the rate limit (a 429 has no CORS header)', () => {
    expect(isGeckoLimit(new Error('Could not reach api.geckoterminal.com (network or CORS).'))).toBeTrue();
    expect(isGeckoLimit(new Error('api.geckoterminal.com answered 404.'))).toBeFalse();
  });
});
