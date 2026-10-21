import { Holder, amountGroup, detectCluster, fundingGroup, timeGroup } from './cluster';
import { parseHolders } from './gmgn';

const S = { strongWallets: 6, strongPct: 15 };
const T0 = 1_800_000_000;
/** 20 holders with spread-out amounts and times. */
const organic = (): Holder[] =>
  Array.from({ length: 20 }, (_, i) => ({ owner: `o${i}`, amount: 1000 * Math.pow(1.5, i), pct: 0.3 + i * 0.25, firstAt: T0 + i * 3 * 3600 }));

describe('holder clusters', () => {
  it('finds nothing in an organic top 20', () => {
    expect(detectCluster(organic(), S)).toBeUndefined();
  });

  it('flags many wallets with the same amount that bought within minutes as strong', () => {
    const h = organic();
    for (let i = 0; i < 9; i++) h[i] = { owner: `c${i}`, amount: 2_000_000 * (1 + (i % 3) * 0.03), pct: 2 + (i % 3) * 0.06, firstAt: T0 + i * 20 };
    const c = detectCluster(h, S)!;
    expect(c.wallets).toBe(9);
    expect(c.signals).toEqual(jasmine.arrayContaining(['amount', 'time']));
    expect(c.strong).toBeTrue();
    expect(c.pct).toBeGreaterThan(15);
    expect(c.text).toContain('9 of the top 20');
    expect(c.text).toContain('within 3 min');
    expect(c.text).not.toMatch(/c\d/);
  });

  it("ignores same amounts alone, or same timing alone (a new token's launch buyers)", () => {
    const h = organic();
    for (let i = 0; i < 8; i++) h[i] = { ...h[i], amount: 500_000, pct: 1 };
    expect(detectCluster(h, S)).toBeUndefined();
    const launch = organic().map((x, i) => ({ ...x, firstAt: T0 + i * 15 }));
    expect(detectCluster(launch, S)).toBeUndefined();
  });

  it('calls a small matching group a weak cluster', () => {
    const h = organic();
    for (let i = 0; i < 5; i++) h[i] = { owner: `c${i}`, amount: 300_000, pct: 1.1, firstAt: T0 + i * 30 };
    const c = detectCluster(h, S)!;
    expect(c.wallets).toBe(5);
    expect(c.strong).toBeFalse();
  });

  it('links look-alike funding: same SOL amount, similar time, different funders', () => {
    const h = organic().map((x, i) => (i < 8 ? { ...x, funder: `f${i}`, fundAmountSol: 1 + i * 0.002, fundedAt: T0 - 176 * 86400 + i * 600, pct: 2.5 } : x));
    expect(fundingGroup(h).length).toBe(8);
    const c = detectCluster(h, S)!;
    expect(c.signals).toContain('funding');
    expect(c.strong).toBeTrue();
  });

  it('groups by amount and time windows', () => {
    const h: Holder[] = [10, 11, 12, 50, 100].map((a, i) => ({ owner: `${i}`, amount: a, pct: 1, firstAt: T0 + i * 60 }));
    expect(amountGroup(h).length).toBe(3);
    expect(timeGroup(h, 2).length).toBe(3);
  });

  it('parses GMGN holders with funding, tolerating missing fields', () => {
    const list = parseHolders({
      list: [
        { address: 'w1', amount_percentage: 0.021, native_transfer: { from_address: 'f1', amount: 1_000_000_000, timestamp: 1700000000 } },
        { address: 'w2', amount_percentage: 2.1 },
        { nope: true },
      ],
    });
    expect(list.length).toBe(2);
    expect(list[0].pct).toBeCloseTo(2.1, 5);
    expect(list[0].fundAmountSol).toBe(1);
    expect(list[0].funder).toBe('f1');
    expect(list[1].funder).toBeUndefined();
  });
});
