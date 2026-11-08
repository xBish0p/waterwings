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

  it('leaves your own wallets out, counts listed wallets as known and bots separately', () => {
    const scores = new Map([
      ['a', score({})],
      ['b', score({ winPct: 30 })],
      ['c', score({ perDay: 40 })],
      ['me', score({})],
    ]);
    const s = summarize(['a', 'b', 'c', 'd', 'e', 'me', 'a'], scores, new Set(['d']), new Set(['me']));
    expect(s).toEqual({ owners: 5, scored: 3, known: 3, yours: 1, bots: 1, pending: 2 });
  });

  it('writes the line', () => {
    expect(lpLine({ owners: 0, scored: 0, known: 0, yours: 0, bots: 0, pending: 0 })).toBe('No other LPs in this pool right now');
    expect(lpLine({ owners: 12, scored: 12, known: 0, yours: 0, bots: 0, pending: 0 })).toBe('LPs here: 12 · no known winners');
    expect(lpLine({ owners: 201, scored: 10, known: 3, yours: 1, bots: 2, pending: 191 })).toBe('LPs here: 201 · 3 known winners (1 on your list) · 2 bots · 10 of 201 scored');
  });
});
