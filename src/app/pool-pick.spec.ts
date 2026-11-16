import { feeYieldPctDay, rankPools } from './pool-pick';

// Marvin-SOL's pools on 16 Nov (from Corey's screenshot).
const marvin = [
  { address: 'b100', tvl: 35514, volume24h: 283526, baseFeePct: 1, dynamicFeePct: 1.69 },
  { address: 'b80', tvl: 6047, volume24h: 105360, baseFeePct: 1, dynamicFeePct: 1.08 },
  { address: 'b125', tvl: 1517, volume24h: 11781, baseFeePct: 1.5, dynamicFeePct: 2.64 },
  { address: 'b200', tvl: 0, volume24h: 314, baseFeePct: 1 },
  { address: 'b125b', tvl: 0, volume24h: 0, baseFeePct: 1 },
];

describe('pool pick', () => {
  it('works out fee yield a day from volume, the fee now and TVL', () => {
    expect(feeYieldPctDay(marvin[0])).toBeCloseTo(13.49, 1);
    expect(feeYieldPctDay(marvin[1])).toBeCloseTo(18.82, 1);
    expect(feeYieldPctDay(marvin[3])).toBeUndefined();
  });

  it('ranks usable pools by yield, flags thin and dead ones, marks the best and a deeper alternative', () => {
    const r = rankPools(marvin);
    expect(r.map((x) => [x.pool.address, x.status, x.badge])).toEqual([
      ['b80', 'ok', 'best'],
      ['b100', 'ok', 'deeper'],
      ['b125', 'thin', undefined],
      ['b200', 'dead', undefined],
      ['b125b', 'dead', undefined],
    ]);
    expect(r[0].note).toBe('most fees per SOL among pools with real depth');
    expect(r[1].note).toContain('6× the liquidity');
  });

  it('has no best when every pool is thin or dead, and no deeper one when the best is also the deepest', () => {
    expect(rankPools(marvin.slice(2)).some((x) => x.badge)).toBeFalse();
    const r = rankPools([marvin[0], { ...marvin[1], volume24h: 10000 }]);
    expect(r[0].pool.address).toBe('b100');
    expect(r.some((x) => x.badge === 'deeper')).toBeFalse();
  });
});
