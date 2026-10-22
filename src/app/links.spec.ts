import { gmgnUrl, poolLink } from './links';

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
