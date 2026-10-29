import { SmartLpFields, holdText, smartLine, smartSummary, usdText } from './smart-lp';

const fields: SmartLpFields = {
  name: 'Test - Wrapped SOL',
  walletCount: 3,
  wallets: [
    { winRatePct: 75, holdMin: 132, positionsNow: 2, deployedUsd: 703, positions: [{ shape: 'Spot', inRange: false, side: 'above', widthPct: 292, bins: 70 }, { inRange: true, bins: 40 }] },
    { winRatePct: 85, holdMin: 22, positionsNow: 1, deployedUsd: 1500, positions: [{ inRange: true }] },
    { winRatePct: 65, holdMin: 60, positionsNow: 0, closingOnly: true, positions: [] },
  ],
};

describe('Smart LP summary', () => {
  it('counts wallets in the pool and closing, money deployed, and the typical wallet', () => {
    const s = smartSummary(fields)!;
    expect([s.walletCount, s.inPool, s.closing, s.deployedUsd]).toEqual([3, 2, 1, 2203]);
    expect(s.medianWinRatePct).toBe(75);
    expect(s.medianHoldMin).toBe(60);
    expect(s.inRangeShare).toBeCloseTo(2 / 3);
    // Ranges, not "positions": the check log drops that key from saved results.
    expect(s.wallets[0].ranges.length).toBe(2);
    expect('positions' in s.wallets[0]).toBeFalse();
    expect(smartSummary(undefined)).toBeUndefined();
  });

  it('reads as one line', () => {
    expect(smartLine(smartSummary(fields)!)).toBe('2 smart LPs in ($2.2K) · 1 closing · win rate ~75% · usually hold ~1h');
    expect([holdText(22), holdText(132), holdText(4320), usdText(-1275), usdText(28800)]).toEqual(['22m', '2.2h', '3d', '-$1.3K', '$28.8K']);
  });
});
