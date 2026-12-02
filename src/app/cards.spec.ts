import { PoolHolding } from './models';
import { LinkEvent, PoolPosition, cardDomId, cardKeys, cardTag, holdingId, manualPnl, numberCards, optNum, rebalanceLink, runChains, splitHolding, verifiedChain } from './cards';

const pos = (address: string, created: number, closed: number | undefined, depositSol: number, withdrawSol: number, pnlUsd = 0): PoolPosition => ({
  address,
  created,
  closed,
  depositSol,
  withdrawSol,
  depositUsd: depositSol * 100,
  withdrawUsd: withdrawSol * 100,
  pnlUsd,
  pnlPct: depositSol > 0 ? (pnlUsd / (depositSol * 100)) * 100 : 0,
});

const holding = (positions: string[], extra: Partial<PoolHolding> = {}): PoolHolding => ({
  wallet: { address: 'W', label: 'HawkFi', hawkfi: true },
  poolAddress: 'P',
  tokenX: 'MAMESUKE',
  tokenY: 'SOL',
  tokenXMint: 'm',
  tokenYMint: 's',
  binStep: 100,
  balancesUsd: 300,
  unclaimedFeesUsd: 3,
  totalDepositUsd: 300,
  pnlUsd: 0,
  pnlPct: 0,
  feePerTvl24h: 0,
  positions,
  positionsOutOfRange: [],
  pnlReliable: false,
  ...extra,
});

describe('runChains', () => {
  it('keeps two concurrent HawkFi positions in one pool apart through interleaved rebalances', () => {
    // Chain 1 (1 SOL): A → C → E. Chain 2 (2 SOL), opened later: B → D → F. Rebalances seconds apart.
    const ps = [
      pos('A', 1000, 5000, 1, 1.02),
      pos('B', 3000, 5010, 2, 1.95),
      pos('C', 5003, 9000, 1.02, 1.05),
      pos('D', 5012, 9020, 1.95, 2.1),
      pos('E', 9004, undefined, 1.05, 0),
      pos('F', 9025, undefined, 2.1, 0),
    ];
    const c = runChains(ps);
    expect(c.get('E')!.map((p) => p.address)).toEqual(['E', 'C', 'A']);
    expect(c.get('F')!.map((p) => p.address)).toEqual(['F', 'D', 'B']);
  });

  it('matches by value when both closes are equally near', () => {
    const ps = [pos('A', 0, 1000, 1, 1), pos('B', 0, 1000, 3, 3), pos('C', 1010, undefined, 3, 0), pos('D', 1010, undefined, 1, 0)];
    const c = runChains(ps);
    expect(c.get('C')!.map((p) => p.address)).toEqual(['C', 'B']);
    expect(c.get('D')!.map((p) => p.address)).toEqual(['D', 'A']);
  });

  it('scamsem: rebalances (same second) chain, your own reopens 46-51 s later and a token-only open in between do not', () => {
    const ps = [
      pos('P9', 7000, 7222, 1.09, 1.09),
      pos('P10', 7273, 8687, 4.3, 4.5), // opened 51 s after P9 closed: you, not HawkFi
      pos('P11', 8733, 8887, 1, 1), // 46 s after P10: you again
      pos('P12', 8887, 10474, 3.07, 3.1),
      pos('P13', 9012, undefined, 0.49, 0), // your second position (token only)
      pos('P14', 10474, 10535, 1.07, 1.07),
      pos('P15', 10535, undefined, 8.1, 6.9),
    ];
    const c = runChains(ps);
    expect(c.get('P15')!.map((p) => p.address)).toEqual(['P15', 'P14', 'P12', 'P11']);
    expect(c.get('P13')!.map((p) => p.address)).toEqual(['P13']);
  });

  it('a reopen more than 10 seconds after a close starts a new chain', () => {
    const c = runChains([pos('A', 0, 1000, 1, 1), pos('B', 1020, undefined, 1, 0)]);
    expect(c.get('B')!.map((p) => p.address)).toEqual(['B']);
  });
});

describe('splitHolding', () => {
  it('one holding per position, the pool balance shared by each one’s value', () => {
    const h = holding(['E', 'F'], { positionsOutOfRange: ['F'] });
    const [e, f] = splitHolding(h, [pos('E', 0, undefined, 1, 0), pos('F', 0, undefined, 2, 0)]);
    expect(e.positions).toEqual(['E']);
    expect(f.positionsOutOfRange).toEqual(['F']);
    expect(e.positionsOutOfRange).toEqual([]);
    expect(e.balancesUsd).toBeCloseTo(100);
    expect(f.balancesUsd).toBeCloseTo(200);
    expect(f.totalDepositUsd).toBeCloseTo(200);
  });

  it('shares evenly when the list is missing, and leaves a single position alone', () => {
    const parts = splitHolding(holding(['E', 'F']), []);
    expect(parts.map((p) => p.balancesUsd)).toEqual([150, 150]);
    const one = holding(['E']);
    expect(splitHolding(one, [])).toEqual([one]);
  });
});

describe('cardKeys', () => {
  it('the first card keeps the pool’s id, a second position gets its own', () => {
    const k = cardKeys(['E', 'F'], new Map([['E', '']]), new Map(), ['']);
    expect(k.get('E')).toBe('');
    expect(k.get('F')).toBe(cardTag('F'));
  });

  it('a rebalanced position takes over its chain’s card', () => {
    const known = new Map([['C', ''], ['D', 'x2']]);
    const chains = new Map([['E', ['E', 'C']], ['F', ['F', 'D']]]);
    const k = cardKeys(['F', 'E'], known, chains, ['', 'x2']);
    expect(k.get('E')).toBe('');
    expect(k.get('F')).toBe('x2');
  });

  it('the only position in a pool that had one card takes it over', () => {
    expect(cardKeys(['G'], new Map(), new Map(), ['x2']).get('G')).toBe('x2');
  });
});

describe('holdingId and numberCards', () => {
  it('ids stay as before for the pool’s first card', () => {
    expect(holdingId(holding(['E']))).toBe('W:P');
    expect(holdingId(holding(['F'], { card: 'x2' }))).toBe('W:P:x2');
  });

  it('numbers cards in a pool oldest first, and leaves single cards unnumbered', () => {
    const hs = numberCards([holding(['F'], { card: 'x2', openedAt: 20 }), holding(['E'], { openedAt: 10 }), { ...holding(['Z'], { openedAt: 5 }), poolAddress: 'Q' }]);
    expect(hs.map((h) => h.cardNo)).toEqual([{ n: 2, of: 2 }, { n: 1, of: 2 }, undefined]);
  });

  it('the tag is short and hides the address', () => {
    const t = cardTag('SomeLongPositionAddress1111111111111111111');
    expect(t.length).toBe(6);
    expect(t).toBe(cardTag('SomeLongPositionAddress1111111111111111111'));
  });
});

describe('rebalanceLink and verifiedChain (scamsem, from the Meteora events)', () => {
  const ev = (type: string, t: number, slot: number, sig: string): LinkEvent => ({ type, t, slot, sig });
  // Each position: its first add and its last remove (times in ms, slots as on chain).
  const P: Record<string, LinkEvent[]> = {
    P2: [ev('add', 1000, 100, 'a'), ev('remove', 2000, 200, 'r2')],
    P3: [ev('add', 2000, 200, 'r2'), ev('remove', 3000, 300, 'r3')], // same transaction as P2's last remove
    P11: [ev('add', 50_000, 5000, 'a11'), ev('remove', 60_000, 5100, 'r11')],
    P12: [ev('add', 60_000, 5101, 'a12'), ev('remove', 70_000, 5200, 'r12')], // another transaction, 1 slot later
    P9: [ev('add', 0, 0, 'x'), ev('remove', 10_000, 900, 'r9')],
    P10: [ev('add', 61_000, 1027, 'a10'), ev('remove', 49_000, 4880, 'r10')], // you, 51 s (127 slots) later
    Pquick: [ev('add', 11_000, 905, 'q')], // you again, 5 slots (2 s) later: a different block
  };
  const get = (a: string) => P[a];

  it('chains same-transaction and within-2-slot rebalances; your own reopens are new runs, however quick', () => {
    expect(rebalanceLink(P['P2'], P['P3'])).toBeTrue();
    expect(rebalanceLink(P['P11'], P['P12'])).toBeTrue();
    expect(rebalanceLink(P['P9'], P['P10'])).toBeFalse();
    expect(rebalanceLink(P['P9'], P['Pquick'])).toBeFalse();
  });

  it('cuts a run at the first link that is not a rebalance, and waits when events are missing', () => {
    expect(verifiedChain(['P12', 'P11', 'P10', 'P9'], get)).toEqual({ chain: ['P12', 'P11'], unknown: false });
    expect(verifiedChain(['P3', 'P2'], get)).toEqual({ chain: ['P3', 'P2'], unknown: false });
    // Not read yet: the run waits instead of guessing.
    expect(verifiedChain(['P3', 'Pmissing'], get)).toEqual({ chain: ['P3'], unknown: true });
    expect(rebalanceLink([], P['P3'])).toBeUndefined();
  });
});

describe('manual PnL', () => {
  it("uses Meteora's SOL figures, not its USD PnL at today's SOL price", () => {
    // FOOD on 13 Nov: −4.0% in USD, −4.4% in SOL; USD at today's price gave a different SOL figure.
    expect(manualPnl({ pnlUsd: -7.2, pnlPct: -4.01, pnlSol: -0.1018, pnlSolPct: -4.44 }, 79.5)).toEqual({ sol: -0.1018, pct: -4.44, inSol: true });
    const old = manualPnl({ pnlUsd: -7.95, pnlPct: -4.01 }, 79.5);
    expect(old.inSol).toBeFalse();
    expect(old.sol).toBeCloseTo(-0.1, 6);
  });

  it('treats a missing Meteora number as missing, not 0', () => {
    expect(optNum(undefined)).toBeUndefined();
    expect(optNum('')).toBeUndefined();
    expect(optNum('-0.10175')).toBeCloseTo(-0.10175, 9);
    expect(optNum(0)).toBe(0);
  });
});

describe('cardDomId', () => {
  it('keeps letters and digits, the last 24', () => {
    expect(cardDomId('Wallet1:Pool2|#3')).toBe('Wallet1Pool23');
    expect(cardDomId('x'.repeat(30) + ':ABC').length).toBe(24);
  });
});
