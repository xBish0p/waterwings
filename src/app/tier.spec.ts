import { toPace } from './candles.service';
import { entryExamples, featurize } from './learn';
import { markVerdict, replayCheck } from './poolcheck';
import { recoveryOutlook } from './recovery';
import { EARLY_WINDOWS, ESTABLISHED_WINDOWS, tierFor, tierOf } from './tier';

const NOW = 1_800_000_000;
const DAY = 86_400_000;

describe('token tiers', () => {
  it('is established from market cap or age, else early', () => {
    const now = NOW * 1000;
    expect(tierOf(6_000_000, now - DAY, now, 5_000_000, 7)).toBe('established');
    expect(tierOf(200_000, now - 8 * DAY, now, 5_000_000, 7)).toBe('established');
    expect(tierOf(200_000, now - DAY, now, 5_000_000, 7)).toBe('early');
    expect(tierOf(undefined, undefined, now, 5_000_000, 7)).toBe('early');
  });

  it('judges established volume on the last hour against the 6h before', () => {
    // 13h of 5m candles: $100 each, the last hour $400 each.
    const candles = Array.from({ length: 156 }, (_, i) => ({ t: NOW - (156 - i) * 300, volume: i >= 144 ? 400 : 100, close: 1 }));
    const p = toPace({ source: 't', resolutionSec: 300, candles }, NOW, ESTABLISHED_WINDOWS)!;
    expect(p.recentMinutes).toBe(60);
    expect(p.baseMinutes).toBe(360);
    expect(p.recentPerMin / p.basePerMin).toBeCloseTo(4, 5);
    expect(p.windows?.tier).toBe('established');
    // Keeps enough history for the 12h trend.
    expect(p.candles.length).toBeGreaterThanOrEqual(144);
  });
});

describe('accumulation', () => {
  const candles = Array.from({ length: 240 }, (_, i) => ({ t: NOW - (239 - i) * 60, volume: 100, close: 1 }));
  const base = { seriousRisk: false, likelyScore: 60, unlikelyScore: 40, candles };
  const market = (numNetBuyers: number, buy: number, sell: number) => ({
    stats: { '1h': { holderChange: 0.5, buyVolume: buy, sellVolume: sell, numNetBuyers }, '6h': { holderChange: 1 } },
  });

  it('reads more holders and net buyers against dollar selling as accumulation', () => {
    const o = recoveryOutlook({ ...base, market: market(25, 800, 1000) })!;
    expect(o.accumulation).toContain('25 net buyers');
    expect(o.netSellers).toBeFalse();
    expect(o.signals.find((s) => s.name === 'Accumulation')?.points).toBe(8);
    expect(o.features.accumulation).toBe(1);
  });

  it('is not accumulation when net buyers are falling or dollars lean to buying', () => {
    expect(recoveryOutlook({ ...base, market: market(-5, 800, 1000) })!.accumulation).toBeUndefined();
    expect(recoveryOutlook({ ...base, market: market(25, 1200, 1000) })!.accumulation).toBeUndefined();
  });

  it('labels signals by the tier windows', () => {
    const long = Array.from({ length: 800 }, (_, i) => ({ t: NOW - (799 - i) * 60, volume: 100, close: 1 + i / 1000 }));
    const o = recoveryOutlook({ ...base, candles: long, windows: ESTABLISHED_WINDOWS })!;
    expect(o.signals.map((s) => s.name)).toContain('Price trend 12h');
    expect(o.windows).toBe(ESTABLISHED_WINDOWS);
    expect(recoveryOutlook(base)!.windows).toBe(EARLY_WINDOWS);
  });

  it('feeds size, age and tier to the learner', () => {
    const f = featurize({ accumulation: true, established: true, mcapUsd: 1_000_000, tokenAgeDays: 7 } as any);
    expect(f.accumulation).toBe(1);
    expect(f.established).toBe(1);
    expect(f.mcapSize).toBeCloseTo(0, 5);
    expect(f.tokenAge).toBeCloseTo(Math.tanh(1), 5);
  });
});

describe('24h verification', () => {
  const t0 = NOW;
  const plan = { depositSol: 1, bins: 60, shape: 'Spot' as const, binStep: 100, lpFeePct: 1, shares: new Array(60).fill(0.05), solUsd: 100, tpPct: 50, slPriceRatio: 0.3 };
  // Down 10% over the first 4h (5m candles), then back to +20% by 24h (30m candles).
  const early = Array.from({ length: 72 }, (_, i) => ({ t: t0 + i * 300, close: 1 - Math.min(i * 5, 240) / 2400, volume: 0 }));
  const late = Array.from({ length: 37 }, (_, i) => ({ t: t0 + 6 * 3600 + i * 1800, close: 0.9 + (0.3 * i) / 36, volume: 0 }));
  const candles = [...early, ...late].map((c) => ({ ...c, high: c.close, low: c.close }));

  it('marks 4h and 24h separately', () => {
    const r = replayCheck(plan, t0, candles)!;
    expect(r.at.map((a) => a.h)).toEqual([15, 20, 60, 240, 1440]);
    expect(r.minutes).toBe(1440);
    // SOL-sided: a dip loses, recovery above the range earns nothing back beyond the deposit.
    expect(markVerdict('Skip', r, 1, 240)).toBe('✓');
    expect(markVerdict('Skip', r, 1, 1440)).toBe(r.at[4].pnlSol < 0 ? '✓' : '✗');
  });

  it('is too early to tell at 24h before it is reached', () => {
    const r = replayCheck(plan, t0, candles.slice(0, 60))!;
    expect(markVerdict('Go', r, 1, 240)).not.toBe('~');
    expect(markVerdict('Go', r, 1, 1440)).toBe('~');
  });
});

describe('entry model', () => {
  const feats = featurize({ trend60: 5 } as any);
  const check = (id: string, kind: 'check' | 'position' = 'check') => ({ id, kind, t: 1, key: id, pool: 'P', symbol: 'X-SOL', inRange: true, label: 'Likely', handScore: 70, model: 'hand', features: feats, verdict: 'Go' }) as any;
  const out = (id: string, h: number, netPct: number) => ({ id, h, scoredAt: 2, returnPct: 0, maxDrawdownPct: 0, basis: 'net', netPct, recovered: false }) as any;

  it('trains on Pool checks only, judged on net SOL at 24h, else 4h', () => {
    const ex = entryExamples(
      [check('a'), check('b'), check('c'), check('d', 'position')],
      [out('a', 240, -2), out('a', 1440, 3), out('b', 240, 1), out('c', 60, 5), out('d', 240, 9)],
    );
    expect(ex.map((e) => e.y)).toEqual([1, 1]);
  });

  it('shows the entry score while learning and averages it in once active', () => {
    const candles = Array.from({ length: 240 }, (_, i) => ({ t: NOW - (239 - i) * 60, volume: 100, close: 1 }));
    const base = { seriousRisk: false, likelyScore: 60, unlikelyScore: 40, candles, market: { stats: { '1h': { holderChange: 1 } } } };
    const model = { bias: -3, weights: Object.fromEntries(Object.keys(feats).map((k) => [k, 0])) as any };
    const learning = recoveryOutlook({ ...base, entry: { model, active: false } })!;
    expect(learning.scoreFrom).toBe('hand');
    expect(learning.score).toBe(learning.handScore);
    expect(learning.entryScore).toBe(5);
    const active = recoveryOutlook({ ...base, entry: { model, active: true } })!;
    expect(active.scoreFrom).toBe('hand+entry');
    expect(active.score).toBe(Math.round((active.handScore + 5) / 2));
  });
});

describe('tierFor', () => {
  const t = { establishedMcapUsd: 1_000_000, establishedAgeDays: 7 };
  const now = Date.UTC(2026, 0, 31);
  it('takes the first market cap and creation time any risk source gives', () => {
    expect(tierFor([undefined, { mcapUsd: 2_000_000 }], now, t)).toBe('established');
    expect(tierFor([{ mcapUsd: 10_000 }, { mcapUsd: 2_000_000 }], now, t)).toBe('early');
    expect(tierFor([{}, { tokenCreatedAt: now - 8 * 86_400_000 }], now, t)).toBe('established');
    expect(tierFor([], now, t)).toBe('early');
  });
});
