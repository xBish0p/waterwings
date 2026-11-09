import { scoringAllowed } from './known-lps.service';
import { classify, rpcLabel } from '../usage';
import { LpScore, isBot, isWinning, lpLine, scoreFromPortfolio, summarize } from './known-lps';

const score = (o: Partial<LpScore>): LpScore => ({ pools: 10, winPct: 60, netSol: 2, perDay: 3, at: 0, ...o });

describe('known LPs', () => {
  it('scores a portfolio answer: pools, win share, net SOL and positions a day', () => {
    const s = scoreFromPortfolio({ pools: [{ pnlSol: '1.5' }, { pnlSol: -0.5 }, { pnlSol: 0.25 }, {}], totalPositions: 60 }, 30, 7);
    expect(s).toEqual({ pools: 4, winPct: 50, netSol: 1.25, perDay: 2, at: 7 });
  });

  it('reads an empty answer as no record', () => {
    expect(scoreFromPortfolio({}, 30, 0)).toEqual({ pools: 0, winPct: 0, netSol: 0, perDay: 0, at: 0 });
  });

  it('needs five pools, a 55% win share and a net gain to count as winning', () => {
    expect(isWinning(score({}))).toBeTrue();
    expect(isWinning(score({ pools: 4 }))).toBeFalse();
    expect(isWinning(score({ winPct: 50 }))).toBeFalse();
    expect(isWinning(score({ netSol: -0.1 }))).toBeFalse();
  });

  it('calls 20 or more positions a day a bot', () => {
    expect(isBot(score({ perDay: 20 }))).toBeTrue();
    expect(isBot(score({ perDay: 19 }))).toBeFalse();
  });

  it('leaves your own wallets out, counts listed wallets as known, and says which winners are bots', () => {
    const scores = new Map([
      ['a', score({})],
      ['b', score({ winPct: 30 })],
      ['c', score({ perDay: 40 })],
      ['me', score({})],
    ]);
    const s = summarize(['a', 'b', 'c', 'd', 'e', 'me', 'a'], scores, new Set(['d']), new Set(['me']));
    expect(s).toEqual({ owners: 5, scored: 3, known: 3, yours: 1, bots: 1, winningBots: 1, pending: 2 });
  });

  it('writes the line', () => {
    const z = { owners: 0, scored: 0, known: 0, yours: 0, bots: 0, winningBots: 0, pending: 0 };
    expect(lpLine(z)).toBe('No other LPs in this pool right now');
    expect(lpLine({ ...z, owners: 12, scored: 12, bots: 1 })).toBe('LPs here: 12 · no known winners · 1 bot');
    expect(lpLine({ owners: 365, scored: 10, known: 7, yours: 1, bots: 7, winningBots: 6, pending: 355 })).toBe('LPs here: 365 · 7 known winners (1 on your list, 6 are bots) · 1 other bot · 10 of 365 scored');
  });
});


describe('known LPs lane and usage names', () => {
  it('lets an auto check score only when the lane is idle, a check on screen beside one other loop', () => {
    expect(scoringAllowed(0, true)).toBeTrue();
    expect(scoringAllowed(1, true)).toBeFalse();
    expect(scoringAllowed(1, false)).toBeTrue();
    expect(scoringAllowed(2, false)).toBeFalse();
  });

  it('names its calls apart from the bins read and your own history', () => {
    const owners = { method: 'getProgramAccounts', params: ['prog', { dataSlice: { offset: 40, length: 32 }, filters: [] }] };
    const bins = { method: 'getProgramAccounts', params: ['prog', { filters: [] }] };
    expect(rpcLabel(owners)).toBe('getProgramAccounts (LP positions)');
    expect(rpcLabel(bins)).toBe('getProgramAccounts');
    expect(classify('https://dlmm.datapi.meteora.ag/portfolio?user=x&days_back=30&page_size=50&page=1').purpose).toBe('Known LPs scores');
    expect(classify('https://dlmm.datapi.meteora.ag/portfolio?user=x&days_back=365&page_size=50&page=1').purpose).toBe('portfolio');
  });
});
