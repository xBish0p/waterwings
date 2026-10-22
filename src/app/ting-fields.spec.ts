import { feeTagText, tingLine } from './ting-fields';

describe('tingLine', () => {
  it('shows fees, age, bots and top holders', () => {
    expect(tingLine({ feesSol: 96.4, ageMin: 55, botsPct: 60.531, topPct: 13.22 })).toBe('fees 96 SOL · 55m · bots 61% · top 13%');
  });

  it('adds fees as a % of market cap when a SOL price is known', () => {
    expect(tingLine({ feesSol: 100, mcapUsd: 200_000 }, 200)).toBe('fees 100 SOL (10% of MC)');
  });

  it('leaves out what is missing', () => {
    expect(tingLine({ ageMin: 150, botsPct: 40 })).toBe('3h · bots 40%');
    expect(tingLine({})).toBe('');
  });
});

describe('feeTagText', () => {
  it('names the tag and says what it is based on', () => {
    const t = feeTagText({ feesPerHour: 2.5, bucket: '1-6h', bucketN: 120, pctile: 0.1, tag: 'low' });
    expect(t?.label).toBe('Low fees for its age');
    expect(t?.detail).toContain('bottom quarter of 120 stored Ting alerts aged 1-6h');
  });

  it('has nothing to show without a tag', () => {
    expect(feeTagText({ feesPerHour: 5, bucket: 'under 1h', bucketN: 3, pctile: 0.5 })).toBeUndefined();
  });
});
