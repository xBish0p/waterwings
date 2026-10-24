import { feeTagText, tingChips, tingLine, tingName } from './ting-fields';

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

describe('tingName', () => {
  it('lists a volume alert by its first line', () => {
    expect(tingName('🔥 Solana Intelligence (VECTOR)\n\n💰 MCap $183.61K')).toEqual({ icon: '🔥', name: 'Solana Intelligence (VECTOR)', call: false });
  });

  it('lists an LP Army call by its token, with the call icon', () => {
    const text = '📣 LP Army Degen Calls\n\n🔥 AudaCity (DacityCoin)\nADDRESS\n🦎 GMGN · 🪐 Jup · 🐦 X\n\nsomeone posted\n\n🏊 TOP Pool DacityCoin-SOL 200/5';
    expect(tingName(text)).toEqual({ icon: '📣', name: 'AudaCity (DacityCoin)', call: true });
  });
});

describe('tingChips', () => {
  it('gives fees with its tag, age, bots and top holders, leaving out what is missing', () => {
    const chips = tingChips({ feesSol: 667.2, ageMin: 26 * 1440, botsPct: 17.2 }, { feesPerHour: 1, bucket: 'over 24h', bucketN: 23, pctile: 0.9, tag: 'high' });
    expect(chips.map((c) => c.text)).toEqual(['fees 667 SOL · high', '26d', 'bots 17%']);
    expect(chips[0].tone).toBe('high');
    expect(tingChips({ feesSol: 1.4, topPct: 22.4 }).map((c) => c.text)).toEqual(['fees 1.4 SOL', 'top 22%']);
  });
});
