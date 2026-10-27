import { feeTier, gambleView, rugRisk } from './rug-risk';
import { linkedHolders, sellImpact } from './cluster';
import { TokenRisk } from './models';

const risk = (patch: Partial<TokenRisk> = {}): TokenRisk => ({ mint: 'M', sources: [], flags: [], errors: [], ...patch });

describe('rug risk', () => {
  it('calls unlocked LP High from 30%, Elevated below that, Low when locked or burned', () => {
    expect(rugRisk(risk({ lpLockedPct: 58.5 })).level).toBe('High'); // BOGGO
    expect(rugRisk(risk({ lpLockedPct: 89 })).level).toBe('Elevated');
    expect(rugRisk(risk({ lpLockedPct: 100 })).level).toBe('Low');
    expect(rugRisk(risk()).level).toBe('Unknown');
    // A generic low-liquidity flag isn't a pull risk.
    expect(rugRisk(risk({ lpLockedPct: 100, flags: ['RugCheck flags "Low Liquidity".'] })).level).toBe('Low');
    expect(rugRisk(risk({ lpLockedPct: 58.5 })).reasons[0]).toContain("42% of the main pool's LP isn't locked or burned");
  });
});

describe('fee tier for a knowing gamble', () => {
  it('rates under 3% too low, 3-5% good, 10% amazing, and shows for risky or new pools', () => {
    expect(feeTier(1)!.label).toBe('too low');
    expect(feeTier(3)!.label).toBe('good');
    expect(feeTier(5)!.label).toBe('good');
    expect(feeTier(10)!.label).toBe('amazing');
    expect(gambleView({ level: 'Low', reasons: [] }, 5)).toBeTrue();
    expect(gambleView({ level: 'Low', reasons: [] }, 50)).toBeFalse();
    expect(gambleView({ level: 'High', reasons: [] }, 50)).toBeTrue();
  });
});

describe('linked holders', () => {
  const h = (owner: string, pct: number, firstSig?: string, distributor?: string) => ({ owner, amount: pct * 10, pct, firstSig, distributor });

  it('links holders who bought in the same transaction or were sent the token by the same wallet', () => {
    const l = linkedHolders([h('a', 5, 'tx1'), h('b', 4, 'tx1'), h('c', 3, 'tx2', 'D'), h('d', 2, 'tx3', 'D'), h('e', 6, 'tx4')])!;
    expect(l.groups.map((g) => g.how)).toEqual(['same buy', 'same distributor']);
    expect(l.wallets).toBe(4);
    expect(l.pct).toBe(14);
    expect(linkedHolders([h('a', 5, 'tx1'), h('b', 4, 'tx2')])).toBeUndefined();
    // Different transactions in the same block: a bundle.
    const b = linkedHolders([{ ...h('a', 5, 'tx1'), firstSlot: 7 }, { ...h('b', 4, 'tx2'), firstSlot: 7 }, { ...h('c', 3, 'tx3'), firstSlot: 9 }])!;
    expect(b.groups).toEqual([{ wallets: 2, pct: 9, how: 'same block' }]);
  });
});

describe('sell impact through DLMM bins', () => {
  it('walks down the bins until the tokens are sold', () => {
    // 1 SOL per bin, price 1 SOL per token, 1% bins: selling 1.5 tokens crosses one bin and part of the next.
    const r = sellImpact([1, 1, 1, 1], 100, 1, 1.5)!;
    expect(r.exhausted).toBeFalse();
    expect(r.dropPct).toBeGreaterThan(1);
    expect(r.dropPct).toBeLessThan(2.1);
    // More than the pool can take: the whole depth, marked exhausted.
    const all = sellImpact([1, 1], 100, 1, 100)!;
    expect(all.exhausted).toBeTrue();
    expect(all.dropPct).toBeCloseTo((1 - Math.pow(1.01, -2)) * 100, 6);
  });
});
