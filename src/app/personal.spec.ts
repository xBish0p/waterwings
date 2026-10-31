import { ClosedPosition, cumulative, hawkfiFee, holdings, periodKeys, progressPct, sparkPoints, summary } from './personal';

const H = 3600;
const pos = (pool: string, created: number, closed: number, dep: number, wd: number, fee = 0): ClosedPosition => ({ pool, pair: pool + '-SOL', created, closed, depositSol: dep, withdrawSol: wd, feesSol: fee });

describe('personal history', () => {
  // A HawkFi run in pool A: three rebalances a few minutes apart, then a new run hours later.
  const hawk = [
    pos('A', 0, 1 * H, 10, 9.5, 0.2),
    pos('A', 1 * H + 60, 2 * H, 9.7, 9.0, 0.1),
    pos('A', 2 * H + 30, 3 * H, 9.1, 9.3, 0.3),
    pos('A', 10 * H, 11 * H, 5, 5.5, 0.1),
  ];

  it('chains HawkFi rebalances into one holding; a direct wallet keeps every close', () => {
    expect(holdings(hawk, true).length).toBe(2);
    expect(holdings(hawk, false).length).toBe(4);
  });

  it('result = withdrawals + fees − deposits; capital = the most deployed at once (re-deposits not added)', () => {
    const [run] = holdings(hawk, true);
    expect(run.positions).toBe(3);
    expect(run.netSol).toBeCloseTo(9.5 + 0.2 + 9.0 + 0.1 + 9.3 + 0.3 - 10 - 9.7 - 9.1, 6);
    expect(run.capitalSol).toBe(10);
    expect(run.path.length).toBe(4);
    // Two positions open at the same time add up.
    const parallel = holdings([pos('B', 0, 2 * H, 4, 4), pos('B', 60, 2 * H + 60, 6, 6)], true);
    expect(parallel[0].capitalSol).toBe(10);
  });

  it('sums fees by month and week, and a cumulative series', () => {
    const hs = holdings(hawk, true);
    const s = summary(hs, hawk);
    expect(s.feesSol).toBeCloseTo(0.7, 6);
    expect(s.holdings).toBe(2);
    expect(s.byMonth.length).toBe(1);
    expect(s.byMonth[0].feesSol).toBeCloseTo(0.7, 6);
    const c = cumulative(hs);
    expect(c.length).toBe(2);
    expect(c[1][1]).toBeCloseTo(s.netSol, 6);
    expect(periodKeys(Date.UTC(2026, 9, 31) / 1000)).toEqual({ month: '2026-10', week: '2026-W44' });
  });

  it('HawkFi fee is a share of fees for HawkFi wallets only', () => {
    expect(hawkfiFee(77.75, true, 8)).toBeCloseTo(6.22, 2);
    expect(hawkfiFee(77.75, false, 8)).toBe(0);
  });

  it('progress and the sparkline', () => {
    expect(progressPct({ poolsKnown: 137, poolsDone: 85, positionsDone: 1000 })).toBe(62);
    expect(progressPct({ poolsKnown: 0, poolsDone: 0, positionsDone: 0 })).toBe(0);
    expect(sparkPoints([[0, 0]], 64, 20)).toBe('');
    expect(sparkPoints([[0, 0], [10, 1], [20, -1]], 64, 20).split(' ').length).toBe(3);
  });
});
