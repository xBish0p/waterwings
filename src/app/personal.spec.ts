import { ClosedPosition, RunPath, afterDip, coversPositions, positionSet, runAccount, runPath, tpAdvice, dammNet, dammSummary, cumulative, hawkfiFee, holdings, hourBucket, losingAfter, stopTest, periodKeys, poolAgeBucket, progressPct, realisedRun, sparkPoints, summary } from './personal';

const H = 3600;
const pos = (pool: string, created: number, closed: number, dep: number, wd: number, fee = 0): ClosedPosition => ({ pool, pair: pool + '-SOL', created, closed, depositSol: dep, withdrawSol: wd, feesSol: fee });

describe('personal history', () => {
  // A HawkFi run in pool A: two rebalances (HawkFi reopens in the same second), then a new run hours later.
  const hawk = [
    pos('A', 0, 1 * H, 10, 9.5, 0.2),
    pos('A', 1 * H, 2 * H, 9.7, 9.0, 0.1),
    pos('A', 2 * H, 3 * H, 9.1, 9.3, 0.3),
    pos('A', 10 * H, 11 * H, 5, 5.5, 0.1),
  ];

  it('chains HawkFi rebalances into one holding; a direct wallet keeps every close', () => {
    expect(holdings(hawk, true).length).toBe(2);
    // You closing and reopening 46 s later (scamsem): a new run, not a rebalance.
    expect(holdings([pos('C', 0, 1 * H, 1, 1.3), pos('C', 1 * H + 46, 2 * H, 1, 0.7)], true).length).toBe(2);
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

  it('your record: after a dip, still losing after N hours, pool age and time of day', () => {
    const hs = holdings(hawk, true);
    // The run dips to −5% after its first close and ends −1.3%: reached −5%, never back to even.
    expect(afterDip(hs, 5)).toEqual({ n: 1, back: 0 });
    expect(afterDip(hs, 50)).toEqual({ n: 0, back: 0 });
    // At 2h it was −8%, it ended −1.3%: not lower.
    expect(losingAfter(hs, 2)).toEqual({ n: 1, endedLower: 0 });
    const created = new Map([['A', -3 * H]]);
    expect(poolAgeBucket(hs, created, 1)?.holdings).toBe(1);
    expect(poolAgeBucket(hs, created, 1)?.label).toBe('pools under 6h old');
    expect(hourBucket(hs, 3)?.holdings).toBe(1);
    expect(hourBucket(hs, 3)?.label).toBe('opens 00:00-06:00 UTC');
  });

  it('the realised part of a run counts positions since the run started', () => {
    const r = realisedRun(hawk, 'A', 0)!;
    expect(r.positions).toBe(4);
    expect(realisedRun(hawk, 'A', 10 * H)!.positions).toBe(1);
    expect(realisedRun(hawk, 'B', 0)).toBeUndefined();
  });

  it('replays stops on the realised path: saved SOL, fired, and fired before a recovery', () => {
    const hs = holdings(hawk, true);
    // The run: −3%, −9%, then ends −4% on 10 SOL. A −5% stop closes at −9% (−0.9 SOL) vs −0.4: it fired before a recovery.
    const [r5, r20] = stopTest(hs, [5, 20]);
    expect(r5.fired).toBe(1);
    expect(r5.firedBeforeRecovery).toBe(1);
    expect(r5.savedSol).toBeCloseTo(-0.5, 6);
    expect(r5.firstHalfSol + r5.secondHalfSol).toBeCloseTo(r5.savedSol, 9);
    expect(r20.fired).toBe(0);
  });
});

describe('DAMM v2 totals', () => {
  it('sums fees and net, by month, apart from the DLMM history', () => {
    const s = dammSummary([
      { pool: 'P', name: 'A-SOL', created: Date.UTC(2026, 8, 1) / 1000, closed: Date.UTC(2026, 8, 2) / 1000, feesSol: 1, feesUsd: 150, netSol: 0.5 },
      { pool: 'Q', name: 'B-SOL', created: Date.UTC(2026, 9, 1) / 1000, closed: Date.UTC(2026, 9, 3) / 1000, feesSol: 2, feesUsd: 300, netSol: -1 },
    ]);
    expect(s.positions).toBe(2);
    expect(s.feesSol).toBe(3);
    expect(s.netSol).toBe(-0.5);
    expect(s.byMonth.map((r) => r.period)).toEqual(['2026-10', '2026-09']);
    expect(s.earliest).toBe(Date.UTC(2026, 8, 2) / 1000);
  });
});

describe('DAMM v2 rows that cannot be valued', () => {
  const amt = (sol: number, tokens = 0, tokensSol = 0, usd = 0) => ({ sol, tokens, tokensSol, usd });
  const z = amt(0);
  it('values a 50/50 deposit at twice its SOL side and ignores a broken token price', () => {
    // 1 SOL + 1,000 tokens in (entry 0.001 SOL each); out 0.4 SOL + 1,500 tokens Meteora prices at 1 SOL each.
    const r = dammNet({ solSide: true, deposits: amt(1, 1000, 1000), withdraws: amt(0.4, 1500, 1500), splitIn: z, splitOut: z, fees: amt(0.05), pnlSol: -1536 });
    expect(r.netSol).toBeCloseTo(0.45 - 2, 9);
    expect(r.note).toContain('Meteora said');
    // A sane token price counts.
    expect(dammNet({ solSide: true, deposits: amt(1, 1000, 1), withdraws: amt(0.9, 1200, 1.3), splitIn: z, splitOut: z, fees: amt(0.1, 50, 0.05), pnlSol: 0.35 }).netSol).toBeCloseTo(0.9 + 1.3 + 0.15 - 2, 9);
  });
  it('never loses more than the deposit; no SOL side keeps Meteora’s PnL unless impossible', () => {
    expect(dammNet({ solSide: true, deposits: amt(1, 1000, 1), withdraws: z, splitIn: z, splitOut: z, fees: z, pnlSol: -474 }).netSol).toBe(-2);
    expect(dammNet({ solSide: false, deposits: amt(0, 0, 2, 300), withdraws: z, splitIn: z, splitOut: z, fees: z, pnlSol: 0.3 })).toEqual({ netSol: 0.3 });
    expect(dammNet({ solSide: false, deposits: amt(0, 0, 2, 300), withdraws: z, splitIn: z, splitOut: z, fees: z, pnlSol: -50 }).flag).toContain('no SOL side');
  });
  it('leaves flagged rows out of the totals', () => {
    const s = dammSummary([
      { pool: 'P', name: 'A-SOL', created: 0, closed: 100, feesSol: 1, feesUsd: 0, netSol: 0.5 },
      { pool: 'Q', name: 'B-SOL', created: 0, closed: 100, feesSol: 0, feesUsd: 0, netSol: -1500, flag: 'x' },
    ]);
    expect(s.netSol).toBe(0.5);
    expect(s.flagged).toBe(1);
    expect(s.flaggedNetSol).toBe(-1500);
  });
});

describe('a HawkFi run account', () => {
  const ev = (type: string, t: number, y: number, x = 0, xUsd = 0) => ({ type, t, x, y, xUsd });
  it('counts only fresh money as capital: re-ranges, moves and compounding are in-run', () => {
    const a = runAccount([
      ev('add', 0, 0.87), ev('add', 0, 0.01), // fresh 0.88
      ev('claim_fee', 10, 0.01), ev('add', 10, 0.0092), // compounding: 92% back, 8% leaves (HawkFi)
      ev('remove', 20, 0.9), ev('add', 20, 0.45), ev('add', 20, 0.45), // move to the next position
      ev('remove', 30, 0.3, 1000, 30), ev('add', 30, 0.3, 1000, 30), // re-range inside a position
    ], 100);
    expect(a.freshSol).toBeCloseTo(0.88, 9);
    expect(a.claimsSol).toBeCloseTo(0.01, 9);
    expect(a.leftSol).toBeCloseTo(0.0008, 9);
    expect(a.leftTokens).toBe(0);
  });
  it('a fresh token deposit is valued at the price then', () => {
    expect(runAccount([ev('add', 0, 0.5, 1000, 50)], 100).freshSol).toBeCloseTo(1.0, 9);
  });
});

describe('walk-away TP', () => {
  const run = (k: string, pts: number[]): RunPath => ({ key: k, freshSol: 1, path: pts.map((v, i) => [i, v] as [number, number]) });
  it('rebuilds a run from events: fresh money, a point when all of it is out, after the fee', () => {
    const e = (pos: string, type: string, t: number, y: number, x = 0) => ({ pos, type, t, x, y, xUsd: x, yUsd: y * 100 });
    const r = runPath('A', [e('A', 'add', 0, 1), e('A', 'claim_fee', 1, 0.1), e('A', 'remove', 2, 1.1), e('B', 'add', 2, 1.1), e('B', 'remove', 3, 1.2)], false, 8)!;
    expect(r.freshSol).toBeCloseTo(1, 9);
    expect(r.path.length).toBe(2);
    expect(r.path[1][1]).toBeCloseTo(((120 + 10 - 100 - 0.8) / 100) * 100, 6);
  });
  it('suggests the best TP at least 5 points above, lowest on a tie, with the next levels', () => {
    const runs = Array.from({ length: 20 }, (_, i) => run('r' + i, i < 10 ? [0, 12, 16, -20] : [0, 12, 30, 5]));
    const a = tpAdvice(runs, 12)!;
    expect(a.runs).toBe(20);
    expect(a.tp).toBe(17);
    expect(a.ladder[0]).toEqual({ tp: 15, p: 1 });
    expect(tpAdvice(runs.slice(0, 5), 12)).toBeUndefined();
    expect(tpAdvice(runs, -3)!.ladder.map((l) => l.tp)).toEqual([10, 15, 25]);
  });

  it('a reopen minutes later is a new run (you closed and opened again); a HawkFi rebalance within seconds is not', () => {
    // CAPY: 0.69 SOL closed at 19:12, a new 1.0 SOL position at 19:14, then rebalances in the same second.
    const m = 60;
    const capy = [pos('C', 0, 11 * m, 0.69, 0.7, 0.01), pos('C', 13 * m, 17 * m, 1.0, 1.05, 0.02), pos('C', 17 * m, 20 * m, 1.05, 1.1, 0.02)];
    const hs = holdings(capy, true);
    expect(hs.length).toBe(2);
    expect(hs[1].positions).toBe(2);
  });
});

describe('coversPositions', () => {
  it('a run read before a second position opened in the pool no longer covers it', () => {
    const run = positionSet(['B', 'A']);
    expect(coversPositions(run, ['A', 'B'])).toBeTrue();
    expect(coversPositions(positionSet(['A']), ['A', 'B'])).toBeFalse();
    expect(coversPositions(positionSet(['A', 'B']), ['B'])).toBeFalse();
    expect(coversPositions(undefined, ['A', 'B'])).toBeTrue();
  });
});
