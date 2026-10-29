import { SolPrice } from './sol-price';

describe('SOL price', () => {
  const jup = (usd: number) => ({ So11111111111111111111111111111111111111112: { usdPrice: usd } });

  it('uses Jupiter when it answers', async () => {
    const p = new SolPrice(async () => jup(105));
    expect(await p.get()).toBe(105);
  });

  it('falls back to CoinGecko when Jupiter is rate-limited', async () => {
    const p = new SolPrice(async (url) => {
      if (url.includes('jup.ag')) throw new Error('lite-api.jup.ag answered 429.');
      return { solana: { usd: 104 } };
    });
    expect(await p.get()).toBe(104);
  });

  it('reuses a price under 2 minutes old without asking again', async () => {
    let now = 0;
    let calls = 0;
    const p = new SolPrice(async () => (calls++, jup(100 + calls)), () => now);
    expect(await p.get()).toBe(101);
    now = 90_000;
    expect(await p.get()).toBe(101);
    now = 130_000;
    expect(await p.get()).toBe(102);
    expect(calls).toBe(2);
  });

  it('keeps the last good price for 30 minutes when both fail, then gives up', async () => {
    let now = 0;
    let fail = false;
    const p = new SolPrice(async () => {
      if (fail) throw new Error('429');
      return jup(100);
    }, () => now);
    expect(await p.get()).toBe(100);
    fail = true;
    now = 20 * 60_000;
    expect(await p.get()).toBe(100);
    now = 40 * 60_000;
    expect(await p.get()).toBe(0);
  });
});
