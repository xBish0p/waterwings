import { assess, tokenVolumeOf } from './advisor';
import { DEFAULT_THRESHOLDS, PoolStats, TokenRisk } from './models';
import { entryCall, plannedHolding } from './poolcheck';

const now = 1_800_000_000_000;
const w = (v: number) => ({ '30m': v, '1h': v, '2h': v, '4h': v, '12h': v, '24h': v });
const tinyPool: PoolStats = { tvl: 20, volume: w(0), feeTvl: w(0), apr: 0, isBlacklisted: false, lpFeePct: 1 };
const summary = { address: 'P', name: 'SXSI-SOL', tokenX: 'SXSI', tokenY: 'SOL', tokenXMint: 'X', tokenYMint: 'SOL', binStep: 100 };
/** A 20-minute-old token trading $30K/min across DEXes. */
const busy = (v5m: number, v1h: number): TokenRisk => ({
  mint: 'X', sources: [], flags: [], errors: [], tokenCreatedAt: now - 20 * 60_000,
  market: { stats: { '5m': { buyVolume: v5m / 2, sellVolume: v5m / 2 }, '1h': { buyVolume: v1h / 2, sellVolume: v1h / 2 } } },
});

describe('token-wide volume', () => {
  it('measures all-DEX volume per minute against the token life when under an hour', () => {
    const tv = tokenVolumeOf([busy(150_000, 600_000)], tinyPool, undefined, DEFAULT_THRESHOLDS, now)!;
    expect(tv.perMin5m).toBe(30_000);
    expect(tv.baseMinutes).toBe(20);
    expect(tv.perMinBase).toBe(30_000);
    expect(tv.interesting).toBeTrue();
  });

  it('does not call a busy token "no recent volume" on a Pool check of a tiny new pool', () => {
    const a = assess(plannedHolding(summary, 100), tinyPool, [busy(150_000, 600_000)], DEFAULT_THRESHOLDS, undefined, now);
    const texts = a.reasons.map((r) => r.text).join(' ');
    expect(texts).not.toContain('No recent volume');
    expect(texts).toContain('Busy token');
    expect(entryCall(a).reasons.join(' ')).not.toContain('No recent volume');
  });

  it('says the volume is elsewhere for a held position in a quiet pool', () => {
    const h = { ...plannedHolding(summary, 100), positions: ['pos1'] };
    const a = assess(h, tinyPool, [busy(150_000, 600_000)], DEFAULT_THRESHOLDS, undefined, now);
    expect(a.reasons.find((r) => r.criterion === 'Volume')?.text).toContain('volume is in other pools');
  });

  it('flags fading token volume on a Pool check', () => {
    const a = assess(plannedHolding(summary, 100), tinyPool, [busy(5_000, 600_000)], DEFAULT_THRESHOLDS, undefined, now);
    expect(a.reasons.some((r) => r.criterion === 'Volume' && /leaving|fading/.test(r.text))).toBeTrue();
  });

  it('does not hold back a busy token that is only cooling from a spike', () => {
    // $14K/min now vs $22K/min over the hour: down 36%, but well above the $5K/min bar.
    const r = { ...busy(72_000, 1_320_000), tokenCreatedAt: now - 2 * 86_400_000 };
    const a = assess(plannedHolding(summary, 100), tinyPool, [r], DEFAULT_THRESHOLDS, undefined, now);
    const vol = a.reasons.filter((x) => x.criterion === 'Volume');
    expect(vol.some((x) => x.level === 'Watch')).toBeFalse();
    expect(vol.some((x) => x.text.startsWith('Volume is cooling but still busy'))).toBeTrue();
  });

  it('treats RugCheck insider clusters as information', () => {
    const r = { ...busy(150_000, 600_000), insiderClusters: 10 };
    const a = assess(plannedHolding(summary, 100), tinyPool, [r], DEFAULT_THRESHOLDS, undefined, now);
    expect(a.reasons.find((x) => x.text.includes('insider wallet cluster'))?.level).toBe('Hold');
  });
});
