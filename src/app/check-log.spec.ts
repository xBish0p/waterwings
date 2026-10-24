import { SNAPSHOT_VERSION, checkLog, compactResult, isOpenCall, outcomesOf, recentRows, savedResult, tingFor } from './check-log';
import type { Outcome, Prediction } from './learn';

const POOL = '6o59SycG85bY81wEd8Tf2S8ETj2N6CcHU1XXyPLo59eZ';
const MINT = 'GWe3TNg1UPxeaSazxK8U49PDAqXCaX9Jc8zbttFLpump';
const WALLET = 'So11111111111111111111111111111111111111112';

const pred = (over: Partial<Prediction>): Prediction => ({ id: 'x', t: 0, key: 'k', pool: POOL, symbol: 'A-SOL', inRange: true, label: 'Uncertain', handScore: 50, features: {} as any, verdict: 'Skip', ...over }) as Prediction;

describe('compactResult', () => {
  const result = {
    name: 'A-SOL',
    solUsd: 187.123456,
    a: {
      holding: { poolAddress: POOL, tokenXMint: MINT, tokenX: 'A', binStep: 100, wallet: { address: WALLET }, positions: [WALLET] },
      pace: { ratio: 1.234567, spark: Array.from({ length: 200 }, (_, i) => i), candles: [{ t: 1, close: 2 }] },
      risks: [{ mint: MINT, holderCluster: { wallets: 6, pct: 12.3456, members: [WALLET] }, watchedFlows: [{ name: WALLET, state: 'selling' }, { name: 'Ansem', state: 'buying' }] }],
    },
    v: { call: 'Go', reasons: ['Volume up'] },
    sided: { paths: [[1, 2, 3]], expectedPnlSol: 0.0123456 },
  };

  it('keeps what is shown, rounded, and versions it', () => {
    const s = compactResult(result);
    expect(s.v).toBe(SNAPSHOT_VERSION);
    expect(s.r.solUsd).toBe(187.1);
    expect(s.r.a.pace.ratio).toBe(1.235);
    expect(s.r.a.holding.poolAddress).toBe(POOL);
    expect(s.r.a.risks[0].mint).toBe(MINT);
    expect(s.r.a.risks[0].holderCluster.wallets).toBe(6);
    expect(s.r.v.reasons).toEqual(['Volume up']);
    expect(s.r.sided.expectedPnlSol).toBe(0.01235);
  });

  it('leaves out raw series, wallet lists and other addresses, and cuts long arrays', () => {
    const s = compactResult(result);
    expect(s.r.a.pace.candles).toBeUndefined();
    expect(s.r.a.pace.spark.length).toBe(120);
    expect(s.r.a.holding.wallet).toBeUndefined();
    expect(s.r.a.holding.positions).toBeUndefined();
    expect(s.r.a.risks[0].holderCluster.members).toBeUndefined();
    expect(s.r.sided.paths).toBeUndefined();
    expect(s.r.a.risks[0].watchedFlows.map((f: any) => f.name)).toEqual([undefined, 'Ansem']);
    expect(JSON.stringify(s)).not.toContain(WALLET);
  });

  it('round-trips through JSON as a result the view can show', () => {
    const saved = JSON.parse(JSON.stringify(compactResult(result)));
    expect(savedResult({ snapshot: saved })?.name).toBe('A-SOL');
  });
});

describe('savedResult', () => {
  it('has nothing for older checks or another snapshot version', () => {
    expect(savedResult({})).toBeUndefined();
    expect(savedResult({ snapshot: { v: SNAPSHOT_VERSION + 1, r: { a: {}, v: {} } } })).toBeUndefined();
  });
});

describe('checkLog', () => {
  it('lists every check of the pool or token, newest first, and nothing else', () => {
    const preds = [
      pred({ id: 'old', t: 1, kind: 'check' }),
      pred({ id: 'new', t: 3, kind: 'check' }),
      pred({ id: 'other-pool-same-token', t: 2, kind: 'check', pool: 'P2', mint: MINT }),
      pred({ id: 'position', t: 4, kind: 'position' }),
      pred({ id: 'unrelated', t: 5, kind: 'check', pool: 'P3', mint: 'M3' }),
    ];
    expect(checkLog(preds, POOL, MINT).map((p) => p.id)).toEqual(['new', 'other-pool-same-token', 'old']);
    expect(checkLog(preds, POOL, undefined).map((p) => p.id)).toEqual(['new', 'old']);
  });
});

describe('outcomesOf', () => {
  it('gives a check\'s outcomes by checkpoint', () => {
    const o = (id: string, h: number) => ({ id, h }) as Outcome;
    expect(outcomesOf('a', [o('a', 240), o('b', 20), o('a', 20)]).map((x) => x.h)).toEqual([20, 240]);
  });
});

describe('recentRows', () => {
  const none = { pinned: [] as string[], hidden: {} as Record<string, number> };
  const checks = [
    pred({ id: 'a1', t: 1, kind: 'check', pool: 'PA', mint: 'MA', verdict: 'Caution' }),
    pred({ id: 'a2', t: 5, kind: 'check', pool: 'PA', mint: 'MA', verdict: 'Go', calls: { quick: 'Caution', hold: 'Go' } }),
    pred({ id: 'b1', t: 4, kind: 'check', pool: 'PB', mint: 'MB' }),
  ];

  it('gives every check its own row, newest first, with its own verdict', () => {
    const rows = recentRows(checks, none);
    expect(rows.map((r) => r.latest.id)).toEqual(['a2', 'b1', 'a1']);
    expect(rows[0].latest.verdict).toBe('Go');
    expect(isOpenCall(rows[0].latest)).toBeTrue();
    expect(rows[2].latest.verdict).toBe('Caution');
  });

  it('knows each token\'s check count, its newest row and the check before', () => {
    const [a2, , a1] = recentRows(checks, none);
    expect([a2.count, a2.newest, a2.previous?.id]).toEqual([2, true, 'a1']);
    expect([a1.count, a1.newest, a1.previous]).toEqual([2, false, undefined]);
  });

  it('puts pinned pools first and leaves out checks hidden with x', () => {
    const rows = recentRows(checks, { pinned: ['PB'], hidden: { PA: 1 } });
    expect(rows.map((r) => r.latest.id)).toEqual(['b1', 'a2']);
  });
});

describe('tingFor', () => {
  const stats = { fields: { feesSol: 667, botsPct: 17 } };
  const tingCheck = pred({ id: 't', t: 1, kind: 'check', pool: 'PA', mint: 'MA', plan: { depositSol: 1, bins: 60, shape: 'Spot', binStep: 100, source: 'ting', ting: stats } as any });
  const manual = pred({ id: 'm', t: 5, kind: 'check', pool: 'PA', mint: 'MA', plan: { depositSol: 1, bins: 60, shape: 'Spot', binStep: 100 } as any });

  it('uses a Ting check\'s own stats', () => {
    expect(tingFor(tingCheck, [tingCheck, manual])).toEqual({ stats, earlier: false });
  });

  it('gives a check run by hand the token\'s earlier Ting stats, marked earlier', () => {
    expect(tingFor(manual, [tingCheck, manual])).toEqual({ stats, earlier: true });
  });

  it('borrows nothing from a later alert or another token', () => {
    const later = { ...tingCheck, id: 'l', t: 9 };
    expect(tingFor(manual, [later, manual])).toBeUndefined();
    expect(tingFor({ ...manual, mint: 'MB', pool: 'PB' }, [tingCheck])).toBeUndefined();
    expect(tingFor(manual, [manual], { MA: { ...stats, t: 9 } })).toBeUndefined();
    expect(tingFor(manual, [manual], { MA: { ...stats, t: 2 } })?.earlier).toBeTrue();
  });
});
