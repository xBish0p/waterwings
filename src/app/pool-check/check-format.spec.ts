import { iconFailed, mins, poolLabel, sol, when } from './check-format';

describe('Pool check formatting', () => {
  it('SOL amounts: three decimals, four under 0.1, a real minus sign', () => {
    expect(sol(1.23456)).toBe('1.235 SOL');
    expect(sol(0.01234)).toBe('0.0123 SOL');
    expect(sol(-0.5)).toBe('−0.500 SOL');
  });

  it('minutes, and hours from 90 minutes', () => {
    expect(mins(20)).toBe('20m');
    expect(mins(89.6)).toBe('90m');
    expect(mins(90)).toBe('1.5h');
    expect(mins(240)).toBe('4.0h');
  });

  it('a time in local format', () => {
    expect(when(0)).toBe(new Date(0).toLocaleString());
  });

  it('pool label with the fee, and the dynamic fee only when it differs', () => {
    expect(poolLabel(100)).toBe('100 bin');
    expect(poolLabel(100, 2)).toBe('100 bin · 2% fee');
    expect(poolLabel(100, 2, 2.001)).toBe('100 bin · 2% fee');
    expect(poolLabel(80, 1, 3.456)).toBe('80 bin · 1% fee (3.46% now)');
  });

  it('a failed icon hides and shows its text label', () => {
    const a = document.createElement('a');
    a.innerHTML = '<img src="x.png" /><span hidden>HF</span>';
    const img = a.querySelector('img')!;
    iconFailed({ target: img } as unknown as Event);
    expect(img.hidden).toBeTrue();
    expect(a.querySelector('span')!.hidden).toBeFalse();
  });
});
