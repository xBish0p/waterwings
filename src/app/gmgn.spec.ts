import { GMGN_HELD, GMGN_OPEN, GMGN_REST, GmgnCancelled, GmgnClient, GmgnPlanLimited, GmgnRateLimited, mergeStats, parseInfo, parseSecurity, rankOf, taggedHolders, fieldNames } from './gmgn';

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
    const { stats: g, errors } = await new GmgnClient(() => 'k', fetchFn).token('MINT');
    expect(errors).toEqual([]);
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

  it('reads the creator wallet from token info, and KOLs tagged renowned', () => {
    expect(parseInfo({ ...INFO, dev: { creator_address: 'DEV' } }).creator).toBe('DEV');
    expect(taggedHolders([{ owner: 'w1', tags: ['renowned'] }, { owner: 'w2', tags: ['fresh_wallet'] }])).toEqual([{ owner: 'w1', name: 'GMGN KOL' }]);
  });

  it('keeps each route\'s error instead of failing silently', async () => {
    const fetchFn = (async (url: string) => {
      if (url.includes('/token/security')) return new Response(JSON.stringify({ code: 403, error: 'PLAN_UPGRADE_REQUIRED', upgrade_message: 'upgrade' }), { status: 403 });
      if (url.includes('/token/info')) return ok(INFO);
      return ok(RANK);
    }) as typeof fetch;
    const c = new GmgnClient(() => 'k', fetchFn);
    const { stats, errors } = await c.token('MINT');
    expect(stats.freshWalletPct).toBeCloseTo(34, 5);
    expect(errors.length).toBe(1);
    expect(errors[0]).toContain('token security');
    // A route the plan can't use isn't asked again.
    await expectAsync(c.get('/v1/token/security', { chain: 'sol', address: 'OTHER' }, 0)).toBeRejectedWithError(GmgnPlanLimited);
  });

  it('calls top holders at /v1/market/token_top_holders', async () => {
    const urls: string[] = [];
    const fetchFn = (async (url: string) => {
      urls.push(url);
      return ok({ list: [{ address: 'w1', amount_percentage: 0.05, tags: ['renowned'], native_transfer: { from_address: 'F', amount: 1.5, timestamp: 10 } }] });
    }) as typeof fetch;
    const h = await new GmgnClient(() => 'k', fetchFn, Date.now, () => 5).topHolders('MINT');
    expect(urls[0]).toContain('/v1/market/token_top_holders?');
    expect(h[0]).toEqual(jasmine.objectContaining({ owner: 'w1', pct: 5, funder: 'F', tags: ['renowned'] }));
  });

  it('sends held positions first, then possible Opens, then the rest', async () => {
    const order: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const fetchFn = (async (url: string) => {
      const a = new URL(url).searchParams.get('address')!;
      order.push(a);
      if (a === 'FIRST') await gate;
      return ok(INFO);
    }) as typeof fetch;
    const c = new GmgnClient(() => 'k', fetchFn, Date.now, () => 50);
    const first = c.get('/v1/token/info', { address: 'FIRST' }, 0, { priority: GMGN_REST });
    const rest = c.get('/v1/token/info', { address: 'REST' }, 0, { priority: GMGN_REST });
    const open = c.get('/v1/token/info', { address: 'OPEN' }, 0, { priority: GMGN_OPEN });
    const held = c.get('/v1/token/info', { address: 'HELD' }, 0, { priority: GMGN_HELD });
    release();
    await Promise.all([first, rest, open, held]);
    expect(order).toEqual(['FIRST', 'HELD', 'OPEN', 'REST']);
  });

  it('paces calls by weight to the plan (Free: 5 per second)', async () => {
    let t = 0;
    const sent: number[] = [];
    const fetchFn = (async () => {
      sent.push(t);
      return ok({ list: [] });
    }) as unknown as typeof fetch;
    const c = new GmgnClient(() => 'k', fetchFn, () => t, () => 5, async (ms) => {
      t += ms;
    });
    // Two top-holder calls (weight 5 each): the second waits a full second.
    await Promise.all([c.topHolders('A'), c.topHolders('B')]);
    expect(sent).toEqual([0, 1000]);
  });

  it('refuses a route heavier than the plan without calling it', async () => {
    let calls = 0;
    const fetchFn = (async () => {
      calls++;
      return ok({});
    }) as unknown as typeof fetch;
    const c = new GmgnClient(() => 'k', fetchFn, Date.now, () => 3);
    await expectAsync(c.topHolders('A')).toBeRejectedWithError(GmgnPlanLimited);
    expect(calls).toBe(0);
  });

  it('drops queued calls by tag (a check that came out Skip)', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const fetchFn = (async (url: string) => {
      if (url.includes('BUSY')) await gate;
      return ok(INFO);
    }) as typeof fetch;
    const c = new GmgnClient(() => 'k', fetchFn, Date.now, () => 50);
    const busy = c.get('/v1/token/info', { address: 'BUSY' }, 0);
    const queued = c.get('/v1/token/info', { address: 'Q' }, 0, { tag: 'check:1' });
    c.cancel('check:1');
    release();
    await busy;
    await expectAsync(queued).toBeRejectedWithError(GmgnCancelled);
  });

  it('fails every queued call during a ban instead of sending it', async () => {
    let calls = 0;
    const fetchFn = (async () => {
      calls++;
      return new Response(JSON.stringify({ code: 429, error: 'RATE_LIMIT_BANNED', reset_at: 9_999_999_999 }), { status: 429 });
    }) as unknown as typeof fetch;
    const c = new GmgnClient(() => 'k', fetchFn, Date.now, () => 50);
    const a = c.get('/v1/token/info', { address: 'A' }, 0);
    const b = c.get('/v1/token/info', { address: 'B' }, 0);
    await expectAsync(a).toBeRejectedWithError(GmgnRateLimited);
    await expectAsync(b).toBeRejectedWithError(GmgnRateLimited);
    expect(calls).toBe(1);
  });
});

describe('GMGN field names (temporary)', () => {
  it('lists nested field names and holder tags, never values or addresses', () => {
    const d = {
      stat: { top_bundler_trader_percentage: 0.4, proxima_bundle_rate: 0.12 },
      list: [{ address: '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU', tags: ['sniper', 'proxima_bundler', '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU'], amount: 5 }],
    };
    const r = fieldNames(d);
    expect(r.fields).toContain('stat.proxima_bundle_rate');
    expect(r.fields).toContain('list[].tags');
    expect(r.tags).toEqual(['proxima_bundler', 'sniper']);
    expect(JSON.stringify(r)).not.toContain('7xKX');
    expect(JSON.stringify(r)).not.toContain('0.12');
  });

  it('never takes values under fields like *_percentage for tags', () => {
    const r = fieldNames({ list: [{ amount_percentage: '0.0412', maker_token_tags: ['bundler'], stage: 'x' }] });
    expect(r.tags).toEqual(['bundler']);
  });

  it('writes a line only when an answer brings new names, and only when the app asks for lines', async () => {
    const answers = [{ list: [] }, { list: [] }, { list: [{ tags: ['sniper'] }] }];
    let n = 0;
    const fetchFn = (async () => ok(answers[n++])) as typeof fetch;
    const c = new GmgnClient(() => 'k', fetchFn, Date.now, () => 50);
    const lines: string[][] = [];
    c.onFields = (l) => lines.push(l.tags);
    for (const m of ['A', 'B', 'C']) await c.topHolders(m).catch(() => undefined);
    await new Promise((r) => setTimeout(r));
    expect(lines.length).toBe(2);
    expect(lines[1]).toEqual(['sniper']);
  });
});
