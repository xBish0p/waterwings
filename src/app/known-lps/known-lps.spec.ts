import { scoringAllowed } from './known-lps.service';
import { classify, rpcLabel } from '../usage';
import { LP_RULES, LpScore, isScalper, isWinning, lpKind, lpLine, scoreFromPortfolio, summarize } from './known-lps';

const score = (o: Partial<LpScore>): LpScore => ({ pools: 20, poolsMonth: 60, winPct: 70, netSol: 5, poolsPerDay: 2, at: 0, ...o });

describe('known LPs', () => {
  it('scores on pools picked over the 30 days, not positions (that total is all-time)', () => {
    const s = scoreFromPortfolio({ pools: [{ pnlSol: '1.5' }, { pnlSol: -0.5 }, { pnlSol: 0.25 }, {}], totalCount: 150, totalPositions: 9000 } as never, 30, 7);
    expect(s).toEqual({ pools: 4, poolsMonth: 150, winPct: 50, netSol: 1.25, poolsPerDay: 5, at: 7 });
    expect(scoreFromPortfolio({}, 30, 0)).toEqual({ pools: 0, poolsMonth: 0, winPct: 0, netSol: 0, poolsPerDay: 0, at: 0 });
  });

  it('calls a wallet like a HawkFi setup (about 5 pools a day, 14 positions each) not a scalper', () => {
    const hawk = scoreFromPortfolio({ pools: Array.from({ length: 50 }, () => ({ pnlSol: 0 })), totalCount: 152, totalPositions: 2135 } as never, 30, 0);
    expect(isScalper(hawk)).toBeFalse();
    expect(isScalper(score({ poolsPerDay: LP_RULES.scalperPoolsPerDay }))).toBeTrue();
  });

  it('needs 5 pools and 4 SOL up to count as winning, whatever the win share', () => {
    expect(isWinning(score({ pools: 5, netSol: 4 }))).toBeTrue();
    expect(isWinning(score({ pools: 5, netSol: 4, winPct: 30 }))).toBeTrue();
    expect(isWinning(score({ pools: 4, netSol: 40 }))).toBeFalse();
    expect(isWinning(score({ pools: 50, netSol: 3.9 }))).toBeFalse();
  });

  it('puts your list first, then scalpers apart, then a winning record', () => {
    expect(lpKind(score({ poolsPerDay: 50 }), true)).toBe('known');
    expect(lpKind(score({ poolsPerDay: 50 }), false)).toBe('scalper');
    expect(lpKind(score({}), false)).toBe('known');
    expect(lpKind(score({ netSol: 2 }), false)).toBe('other');
    expect(lpKind(undefined, false)).toBe('other');
  });

  it('counts automated LPs (vault-owned) whether scored or not, and keeps them in the known winners', () => {
    const scores = new Map([
      ['a', score({})],
      ['b', score({ netSol: 1 })],
      ['c', score({ poolsPerDay: 40 })],
      ['v', score({})],
      ['me', score({})],
    ]);
    const s = summarize(['a', 'b', 'c', 'd', 'e', 'v', 'w', 'me', 'a'], scores, new Set(['d']), new Set(['me']), new Set(['v', 'w']));
    expect(s).toEqual({ owners: 7, scored: 4, known: 3, yours: 1, knownAutomated: 1, automated: 2, scalpers: 1, pending: 3 });
  });

  it('writes the line', () => {
    const z = { owners: 0, scored: 0, known: 0, yours: 0, knownAutomated: 0, automated: 0, scalpers: 0, pending: 0 };
    expect(lpLine(z)).toBe('No other LPs in this pool right now');
    expect(lpLine({ ...z, owners: 12, scored: 12, scalpers: 1 })).toBe('LPs here: 12 · no known winners · 1 scalper');
    expect(lpLine({ owners: 48, scored: 30, known: 3, yours: 1, knownAutomated: 1, automated: 12, scalpers: 2, pending: 18 })).toBe(
      'LPs here: 48 · 3 known winners (1 on your list, 1 automated) · 12 automated · 2 scalpers · 30 of 48 scored',
    );
  });
});

describe('known LPs lane and usage names', () => {
  it('lets an auto check score only when the lane is idle, a check on screen beside one other loop', () => {
    expect(scoringAllowed(0, true)).toBeTrue();
    expect(scoringAllowed(1, true)).toBeFalse();
    expect(scoringAllowed(1, false)).toBeTrue();
    expect(scoringAllowed(2, false)).toBeFalse();
  });

  it('names its calls apart from the bins read, other no-data reads and your own history', () => {
    expect(rpcLabel({ method: 'getProgramAccounts', params: ['prog', { dataSlice: { offset: 40, length: 32 }, filters: [] }] })).toBe('getProgramAccounts (LP positions)');
    expect(rpcLabel({ method: 'getProgramAccounts', params: ['prog', { filters: [] }] })).toBe('getProgramAccounts');
    expect(rpcLabel({ method: 'getMultipleAccounts', params: [[], { dataSlice: { offset: 32, length: 0 } }] })).toBe('getMultipleAccounts (LP owner types)');
    expect(rpcLabel({ method: 'getMultipleAccounts', params: [[], { dataSlice: { offset: 0, length: 0 } }] })).toBe('getMultipleAccounts');
    expect(classify('https://dlmm.datapi.meteora.ag/portfolio?user=x&days_back=30&page_size=50&page=1').purpose).toBe('Known LPs scores');
    expect(classify('https://dlmm.datapi.meteora.ag/portfolio?user=x&days_back=365&page_size=50&page=1').purpose).toBe('portfolio');
  });
});
