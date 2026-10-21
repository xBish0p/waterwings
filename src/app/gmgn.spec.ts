import { GmgnClient, GmgnRateLimited, mergeStats, parseInfo, parseSecurity, rankOf } from './gmgn';

// Shapes as documented in GMGN's gmgn-cli skill docs (token/info, token/security, market/rank).
const INFO = {
  holder_count: 4210,
  stat: {
    top_10_holder_rate: 0.21,
    fresh_wallet_rate: 0.34,
    top_rat_trader_percentage: 0.12,
    top_bundler_trader_percentage: 0.05,
  },
  wallet_tags_stat: { smart_wallets: 4, renowned_wallets: 2, sniper_wallets: 9 },
};
const SECURITY = { rug_ratio: 0.18, is_wash_trading: false, suspected_insider_hold_rate: 0.07, rat_trader_amount_rate: 0.15 };
const RANK = { rank: [{ address: 'OTHER', rank: 1 }, { address: 'MINT', rank: 2, hot_level: 3, smart_degen_count: 5, renowned_count: 1 }] };

const ok = (data: unknown) => new Response(JSON.stringify({ code: 0, data }), { status: 200 });

describe('gmgn', () => {
  it('parses token info into percentages and wallet counts', () => {
    const g = parseInfo(INFO);
    expect(g.holderCount).toBe(4210);
    expect(g.freshWalletPct).toBeCloseTo(34, 5);
    expect(g.ratTraderPct).toBeCloseTo(12, 5);
    expect(g.smartWallets).toBe(4);
    expect(g.kolWallets).toBe(2);
  });

  it('parses security', () => {
    const g = parseSecurity(SECURITY);
    expect(g.rugRatio).toBe(0.18);
    expect(g.washTrading).toBeFalse();
    expect(g.insiderHoldPct).toBeCloseTo(7, 5);
  });

  it('finds a token in the trending list', () => {
    expect(rankOf(RANK, 'MINT')).toEqual({ trendRank: 2, hotLevel: 3, smartWallets: 5, kolWallets: 1 });
    expect(rankOf(RANK, 'NOPE')).toEqual({});
    expect(rankOf({}, 'MINT')).toEqual({});
  });

  it('keeps the riskier percentage when sources overlap', () => {
    const g = mergeStats(parseInfo(INFO), parseSecurity(SECURITY));
    expect(g.ratTraderPct).toBeCloseTo(15, 5);
  });

  it('sends the key header with timestamp and client id, and merges all three calls', async () => {
    const urls: string[] = [];
    const fetchFn = (async (url: string, init?: RequestInit) => {
      urls.push(url);
      expect((init!.headers as Record<string, string>)['X-APIKEY']).toBe('k');
      if (url.includes('/token/info')) return ok(INFO);
      if (url.includes('/token/security')) return ok(SECURITY);
      return ok(RANK);
    }) as typeof fetch;
    const g = await new GmgnClient(() => 'k', fetchFn).token('MINT');
    expect(g.trendRank).toBe(2);
    expect(g.freshWalletPct).toBeCloseTo(34, 5);
    expect(urls.every((u) => u.startsWith('https://openapi.gmgn.ai/v1/') && /timestamp=\d+/.test(u) && /client_id=/.test(u))).toBeTrue();
    expect(urls.some((u) => u.includes('/trade/'))).toBeFalse();
  });

  it('caches per URL', async () => {
    let calls = 0;
    const fetchFn = (async () => {
      calls++;
      return ok(INFO);
    }) as unknown as typeof fetch;
    const c = new GmgnClient(() => 'k', fetchFn);
    await c.get('/v1/token/info', { chain: 'sol', address: 'A' }, 60_000);
    await c.get('/v1/token/info', { chain: 'sol', address: 'A' }, 60_000);
    expect(calls).toBe(1);
  });

  it('stops sending during a rate-limit cooldown', async () => {
    let t = 1_000_000;
    let calls = 0;
    const fetchFn = (async () => {
      calls++;
      return new Response(JSON.stringify({ code: 429, error: 'RATE_LIMIT_EXCEEDED', reset_at: 1_300 }), { status: 429 });
    }) as unknown as typeof fetch;
    const c = new GmgnClient(() => 'k', fetchFn, () => t);
    await expectAsync(c.get('/v1/token/info', { address: 'A' }, 0)).toBeRejectedWithError(GmgnRateLimited);
    await expectAsync(c.get('/v1/token/info', { address: 'B' }, 0)).toBeRejectedWithError(GmgnRateLimited);
    expect(calls).toBe(1);
    expect(c.coolingDownUntil).toBe(1_300_000);
    t = 1_300_001;
    await expectAsync(c.get('/v1/token/info', { address: 'C' }, 0)).toBeRejected();
    expect(calls).toBe(2);
  });
});
