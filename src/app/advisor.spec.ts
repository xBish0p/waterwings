import { assess, momentum } from './advisor';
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
