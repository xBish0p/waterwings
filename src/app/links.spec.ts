import { checkPoolLink, gmgnUrl, poolLink, tokenMint, worthOpening } from './links';

describe('poolLink', () => {
  it('opens a HawkFi wallet\'s pool on HawkFi', () => {
    const l = poolLink('POOL', true);
    expect(l.site).toBe('HawkFi');
    expect(l.url).toBe('https://www.hawkfi.ag/meteora/POOL');
  });

  it('opens any other wallet\'s pool on Meteora', () => {
    for (const hawkfi of [false, undefined]) {
      const l = poolLink('POOL', hawkfi);
      expect(l.site).toBe('Meteora');
      expect(l.url).toBe('https://app.meteora.ag/dlmm/POOL');
    }
  });
});

describe('gmgnUrl', () => {
  it('links to the token on GMGN', () => {
    expect(gmgnUrl('MINT')).toBe('https://gmgn.ai/sol/token/MINT');
  });
});

describe('checkPoolLink', () => {
  it('opens a checked pool on HawkFi when you track a HawkFi wallet, else on Meteora', () => {
    expect(checkPoolLink('POOL', [{ hawkfi: false }, { hawkfi: true }]).url).toBe('https://www.hawkfi.ag/meteora/POOL');
    expect(checkPoolLink('POOL', [{ hawkfi: false }]).site).toBe('Meteora');
    expect(checkPoolLink('POOL', []).site).toBe('Meteora');
  });
});

describe('worthOpening', () => {
  it('links Open and Wait calls, not all-Skip ones', () => {
    expect(worthOpening(['Caution', 'Go'])).toBeTrue();
    expect(worthOpening(['Caution', 'Caution'])).toBeTrue();
    expect(worthOpening(['Skip', 'Skip'])).toBeFalse();
    expect(worthOpening([undefined])).toBeFalse();
  });
});

describe('tokenMint', () => {
  const SOL = 'So11111111111111111111111111111111111111112';
  it('is the non-SOL side of a pool, either way round; X when neither is SOL', () => {
    expect(tokenMint({ tokenXMint: 'FakeMint1', tokenYMint: SOL })).toBe('FakeMint1');
    expect(tokenMint({ tokenXMint: SOL, tokenYMint: 'FakeMint1' })).toBe('FakeMint1');
    expect(tokenMint({ tokenXMint: 'FakeMintX', tokenYMint: 'FakeMintY' })).toBe('FakeMintX');
  });
});
