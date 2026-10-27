import { poolSanity } from './pool-sanity';

describe('pool sanity', () => {
  it('flags a pool with almost no SOL side as bad, whatever its price', () => {
    const s = poolSanity({ solSide: 0.01, tvlUsd: 3, poolPriceSol: 1e-6, marketPriceUsd: 1e-6 * 180, solUsd: 180 });
    expect(s.level).toBe('bad');
    expect(s.notes[0]).toContain('only 0.01 SOL in the pool');
  });

  it('rates the price gap vs the market: within 5% fine, 5-15% a warning, past 15% bad', () => {
    const at = (poolSol: number) => poolSanity({ solSide: 10, poolPriceSol: poolSol, marketPriceUsd: 180, solUsd: 180 });
    expect(at(1.03).level).toBe('ok');
    expect(at(1.08).level).toBe('warn');
    expect(at(1.08).gapPct).toBeCloseTo(8, 6);
    expect(at(0.8).level).toBe('bad');
    expect(at(0.8).notes[0]).toContain('20% below the market');
  });

  it('says unknown without a market price or pool price', () => {
    expect(poolSanity({ solUsd: 180 }).level).toBe('unknown');
  });
});
