import { assess, momentum, poolAge, recoveryText } from './advisor';
import { toPace } from './candles.service';
import { DEFAULT_THRESHOLDS, PoolHolding, PoolStats } from './models';

const holding = (patch: Partial<PoolHolding> = {}): PoolHolding => ({
  wallet: { address: 'W', label: '', hawkfi: false },
  poolAddress: 'P',
  tokenX: 'MEME',
  tokenY: 'SOL',
  tokenXMint: 'X',
  tokenYMint: 'Y',
  binStep: 100,
  balancesUsd: 1000,
  unclaimedFeesUsd: 0,
  totalDepositUsd: 1000,
  pnlUsd: 50,
  pnlPct: 5,
  feePerTvl24h: 2,
  positions: ['a'],
  positionsOutOfRange: [],
  pnlReliable: true,
  ...patch,
});

const w = (v: number) => ({ '30m': v, '1h': v, '2h': v, '4h': v, '12h': v, '24h': v });
const pool = (vol30m: number, vol4h: number): PoolStats => ({
  tvl: 10000,
  volume: { ...w(0), '30m': vol30m, '4h': vol4h },
  feeTvl: w(0),
  apr: 0,
  isBlacklisted: false,
  lpFeePct: 1,
});

describe('assess', () => {
  const now = 1_000_000_000_000;

  it('ignores PnL when it is unreliable (HawkFi)', () => {
    const h = holding({ pnlUsd: -500, pnlPct: -50, feePerTvl24h: 0.1, pnlReliable: false });
    const a = assess(h, pool(1000, 8000), [], DEFAULT_THRESHOLDS, undefined, now);
    expect(a.reasons.some((r) => r.criterion === 'Fees vs IL' && r.level === 'Close')).toBeFalse();
  });

  it('holds a healthy in-range position', () => {
    expect(assess(holding(), pool(1000, 8000), [], DEFAULT_THRESHOLDS, undefined, now).verdict).toBe('Hold');
  });

  it('closes when fully out of range past the threshold', () => {
    const h = holding({ positionsOutOfRange: ['a'] });
    const since = now - 13 * 3_600_000;
    expect(assess(h, undefined, [], DEFAULT_THRESHOLDS, since, now).verdict).toBe('Close');
    expect(assess(h, undefined, [], DEFAULT_THRESHOLDS, now - 3_600_000, now).verdict).toBe('Watch');
  });

  it('closes when a loss would take too long to earn back', () => {
    // 2% of $1000 = $20/day; a $200 loss needs 10 days.
    const a = assess(holding({ pnlUsd: -200, pnlPct: -20 }), undefined, [], DEFAULT_THRESHOLDS, undefined, now);
    expect(a.verdict).toBe('Close');
    expect(a.reasons[0].criterion).toBe('Fees vs IL');
  });

  it('only watches when volume leaves but nothing else confirms', () => {
    // 4h pace 8000/240 = 33/min; 30m pace 300/30 = 10/min -> 30%, a 70% drop.
    expect(assess(holding(), pool(300, 8000), [], DEFAULT_THRESHOLDS, undefined, now).verdict).toBe('Watch');
  });

  it('closes when volume leaves and holders are leaving too', () => {
    const risk = {
      mint: 'X', sources: [], flags: [], errors: [],
      market: { holderCount: 1000, stats: { '1h': { holderChange: -2 }, '6h': { holderChange: -5 } } },
    };
    expect(assess(holding(), pool(300, 8000), [risk], DEFAULT_THRESHOLDS, undefined, now).verdict).toBe('Close');
  });

  it('holds a 24h crash at Watch while the token is recovering', () => {
    const risk = {
      mint: 'X', sources: [], flags: [], errors: [], priceChange24h: -50,
      market: { holderCount: 1000, stats: { '1h': { holderChange: 1, buyVolume: 2000, sellVolume: 1000, numNetBuyers: 30 }, '6h': { holderChange: 2, buyVolume: 3, sellVolume: 2 } } },
    };
    const a = assess(holding(), pool(5000, 8000), [risk], DEFAULT_THRESHOLDS, undefined, now);
    expect(a.outlook!.label).toBe('Likely');
    expect(a.verdict).toBe('Watch');
  });

  it('prefers candle pace over the Meteora windows', () => {
    const pace = { source: 's', resolutionSec: 15, recentMinutes: 1, recentPerMin: 300, basePerMin: 100, baseMinutes: 30, staleSec: 0, spark: [], candles: [] };
    expect(momentum(pool(300, 8000), pace)!.ratio).toBe(3);
  });

  it('closes on a high RugCheck score even when volume spikes', () => {
    const risk = { mint: 'X', sources: ['RugCheck'], rugScore: 80, flags: [], errors: [] };
    expect(assess(holding(), pool(5000, 8000), [risk], DEFAULT_THRESHOLDS, undefined, now).verdict).toBe('Close');
  });
});

describe('toPace', () => {
  it('compares the last minute with the prior 30 minutes from 15s candles, ignoring the open candle', () => {
    const now = 100_000;
    const candles = [];
    // 31 minutes of completed 15s candles at $25 each ($100/min), last minute at $100 each ($400/min).
    for (let t = now - 15 - 31 * 60; t < now - 15; t += 15) candles.push({ t, volume: t >= now - 75 ? 100 : 25 });
    candles.push({ t: now - 15 + 15, volume: 9999 }); // still open, must be ignored
    const p = toPace({ source: 's', resolutionSec: 15, candles }, now)!;
    expect(p.recentPerMin).toBe(400);
    expect(p.basePerMin).toBe(100);
  });
});

describe('fee APR watch', () => {
  const now = 1_000_000_000_000;
  const feePool = (feeTvl24h: number, createdAt?: number): PoolStats => ({ ...pool(1000, 8000), feeTvl: { ...w(feeTvl24h) }, createdAt });
  const feeWatch = (a: ReturnType<typeof assess>) => a.reasons.find((r) => r.criterion === 'Fees vs IL' && r.level === 'Watch');

  it('says nothing about a position opened minutes ago (the BLACKTOBER case)', () => {
    // A 4-minute-old position: Meteora's own 24h figure is 0.0%, while the pool is earning well.
    const h = holding({ feePerTvl24h: 0, openedAt: now - 4 * 60_000 });
    const a = assess(h, feePool(1.83, now - 30 * 60_000), [], DEFAULT_THRESHOLDS, undefined, now);
    expect(feeWatch(a)).toBeUndefined();
    expect(a.verdict).toBe('Hold');
  });

  it('judges an older position on the pool\'s own 24h fees vs TVL', () => {
    const h = holding({ feePerTvl24h: 0, openedAt: now - 2 * 3_600_000 });
    expect(feeWatch(assess(h, feePool(1.83), [], DEFAULT_THRESHOLDS, undefined, now))).toBeUndefined();
    // 0.01% a day is 3.7% a year: still flagged for a position past the minimum age.
    expect(feeWatch(assess(h, feePool(0.01), [], DEFAULT_THRESHOLDS, undefined, now))?.text).toContain('pool');
  });

  it('calls it too early while a young pool is under the bar', () => {
    const h = holding({ openedAt: now - 2 * 3_600_000 });
    expect(feeWatch(assess(h, feePool(0.01, now - 3 * 3_600_000), [], DEFAULT_THRESHOLDS, undefined, now))).toBeUndefined();
  });

  it('uses the position\'s own figure only once it has lived a day', () => {
    const young = holding({ feePerTvl24h: 0.01, openedAt: now - 3 * 3_600_000 });
    const old = holding({ feePerTvl24h: 0.01, openedAt: now - 30 * 3_600_000 });
    expect(feeWatch(assess(young, undefined, [], DEFAULT_THRESHOLDS, undefined, now))).toBeUndefined();
    expect(feeWatch(assess(old, undefined, [], DEFAULT_THRESHOLDS, undefined, now))?.text).toContain('Your fee APR');
  });

  it('keeps Close signals for a young position', () => {
    const h = holding({ openedAt: now - 4 * 60_000, positionsOutOfRange: ['a'] });
    expect(assess(h, undefined, [], DEFAULT_THRESHOLDS, now - 13 * 3_600_000, now).verdict).toBe('Close');
  });
});

describe('poolAge', () => {
  const now = 1_000_000_000_000;
  const at = (createdAt?: number): PoolStats => ({ ...pool(0, 0), createdAt });

  it('flags a pool under an hour old as new', () => {
    expect(poolAge(at(now - 35 * 60_000), now)).toEqual({ min: 35, isNew: true });
    expect(poolAge(at(now - 2 * 86_400_000), now)?.isNew).toBeFalse();
  });

  it('has nothing when the creation time is unknown', () => {
    expect(poolAge(at(undefined), now)).toBeUndefined();
    expect(poolAge(undefined, now)).toBeUndefined();
  });
});

describe('card volume on the sliding horizon', () => {
  const now = 1_000_000_000_000;
  const band = { band: 4 as const, resolutionSec: 3600, recentMin: 180, baselineMin: 7200, label: '1h' };
  const hz = (z: number, streak: number, trend: 'up' | 'down' = 'up') => ({ band, drift: { z, ratio: 0.36, pctile: 0.05, n: 117, recentVolume: 1, medianVolume: 1 }, trend: { dir: trend, aboveEma: trend === 'up' }, quietStreak: streak });
  // Fast-fading pool by the old windows: last 30m at 10% of the 4h pace.
  const fading = pool(100, 8000);
  const old = holding({ openedAt: now - 3 * 86_400_000 });

  it('calls a quiet but normal multi-day pool Hold, where the old windows said Watch', () => {
    expect(assess(old, fading, [], DEFAULT_THRESHOLDS, undefined, now).verdict).toBe('Watch');
    const a = assess(old, fading, [], DEFAULT_THRESHOLDS, undefined, now, undefined, undefined, undefined, undefined, undefined, undefined, hz(-1.8, 0));
    expect(a.verdict).toBe('Hold');
    expect(a.reasons.find((r) => r.criterion === 'Volume')!.text).toContain('Volume normal for this pool');
  });

  it('calls a fresh quiet spell quiet, not normal, until it lasts', () => {
    const a = assess(old, fading, [], DEFAULT_THRESHOLDS, undefined, now, undefined, undefined, undefined, undefined, undefined, undefined, hz(-3.5, 1));
    expect(a.verdict).toBe('Hold');
    expect(a.reasons.find((r) => r.criterion === 'Volume')!.text).toContain('Volume quiet');
  });

  it('says Watch once a quiet spell outside the pool’s normal lasts 2 bars', () => {
    const a = assess(old, fading, [], DEFAULT_THRESHOLDS, undefined, now, undefined, undefined, undefined, undefined, undefined, undefined, hz(-2.5, 2));
    expect(a.verdict).toBe('Watch');
    expect(a.reasons[0].text).toContain('Volume is fading');
  });

  it('keeps the old windows for positions under 30 minutes', () => {
    const young = holding({ openedAt: now - 10 * 60_000 });
    const a = assess(young, fading, [], DEFAULT_THRESHOLDS, undefined, now, undefined, undefined, undefined, undefined, undefined, undefined, hz(-1, 0));
    expect(a.reasons.find((r) => r.criterion === 'Volume')!.text).not.toContain('normal for this pool');
  });
});

describe('idle above the range', () => {
  const SOL = 'So11111111111111111111111111111111111111112';
  const now = Date.UTC(2026, 10, 1, 8);
  it('a TOKEN-SOL position above its range is Hold (all SOL), with a nudge after 30 minutes', () => {
    const h = holding({ tokenYMint: SOL, positions: ['P'], positionsOutOfRange: ['P'], rangeSide: 'above' });
    const fresh = assess(h, undefined, [], DEFAULT_THRESHOLDS, now - 5 * 60_000, now);
    expect(fresh.verdict).not.toBe('Watch');
    expect(fresh.reasons.find((r) => r.criterion === 'Range')?.text).toContain('Idle: price above your range, all SOL');
    const long = assess(h, undefined, [], DEFAULT_THRESHOLDS, now - 45 * 60_000, now);
    expect(long.reasons.find((r) => r.criterion === 'Range')?.text).toContain('consider re-ranging');
    // Below the range (holding the token) stays a Watch, with the age in minutes.
    const below = assess(holding({ tokenYMint: SOL, positions: ['P'], positionsOutOfRange: ['P'], rangeSide: 'below' }), undefined, [], DEFAULT_THRESHOLDS, now - 5 * 60_000, now);
    expect(below.reasons.find((r) => r.criterion === 'Range')?.level).toBe('Watch');
    expect(below.reasons.find((r) => r.criterion === 'Range')?.text).toContain('first seen 5m ago');
  });
});

describe('fees recovery time', () => {
  it('reads in minutes, hours or days, never 0.0 days, and nothing with no fees coming in', () => {
    expect(recoveryText(1 / 1440)).toBe('under 5 min');
    expect(recoveryText(24 / 1440)).toBe('about 25 min');
    expect(recoveryText(3 / 24)).toBe('about 3 h');
    expect(recoveryText(2)).toBe('about 2 days');
    expect(recoveryText(2.5)).toBe('about 2.5 days');
    expect(recoveryText(14.3)).toBe('about 14 days');
    expect(recoveryText(Infinity)).toBeUndefined();
  });
});

describe('fees vs a loss', () => {
  const now = 1_000_000_000_000;
  const loss = (o: Partial<PoolHolding>) => assess(holding({ pnlUsd: -20, pnlPct: -2, ...o }), pool(1000, 8000), [], DEFAULT_THRESHOLDS, undefined, now).reasons.find((r) => r.criterion === 'Fees vs IL' && /recover/.test(r.text));

  it('is only information when fees win the loss back within 3 hours, a Watch after that', () => {
    // $1000 at 40% a day earns about $16.7 an hour: $20 back in about 1 h.
    expect(loss({ feePerTvl24h: 40 })?.level).toBe('Hold');
    expect(loss({ feePerTvl24h: 40 })?.text).toContain('about 1 h');
    // 2% a day: $20 takes a day.
    expect(loss({ feePerTvl24h: 2 })?.level).toBe('Watch');
  });

  it('reads the loss in SOL when Meteora sends it', () => {
    const r = loss({ feePerTvl24h: 2, pnlSol: -0.25, pnlSolPct: -2.5, balancesSol: 10 });
    expect(r?.text).toContain('Down 0.250 SOL (-2.5%)');
    // 10 SOL at 2% a day: 0.2 SOL a day, so 0.25 SOL takes 30 hours (under 36 h reads in hours).
    expect(r?.text).toContain('about 30 h');
  });
});
