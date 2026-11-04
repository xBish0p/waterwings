import { settledValue } from './value-read';

describe('settledValue', () => {
  const prev = { valueSol: 1.25, valueAt: 0, valueFor: 'P', activeId: 100 };

  it('keeps the last value when a read drops by a third with the price unchanged (mid re-range)', () => {
    const r = settledValue(prev, { valueSol: 0.82, valueAt: 60_000, valueFor: 'P', activeId: 101 }, 100, 30_000);
    expect(r.held).toBeTrue();
    expect(r.valueSol).toBe(1.25);
    expect(r.valueAt).toBe(0);
  });

  it('believes the same drop with no liquidity change in the last 2 minutes (a real loss is never held back)', () => {
    expect(settledValue(prev, { valueSol: 0.82, valueAt: 60_000, valueFor: 'P', activeId: 101 }, 100).held).toBeUndefined();
    expect(settledValue(prev, { valueSol: 0.82, valueAt: 200_000, valueFor: 'P', activeId: 101 }, 100, 30_000).held).toBeUndefined();
  });

  it('believes a drop the price made too, a small drop, a new set of positions, or an old last value', () => {
    expect(settledValue(prev, { valueSol: 0.8, valueAt: 60_000, valueFor: 'P', activeId: 60 }, 100).held).toBeUndefined();
    expect(settledValue(prev, { valueSol: 1.1, valueAt: 60_000, valueFor: 'P', activeId: 100 }, 100).held).toBeUndefined();
    expect(settledValue(prev, { valueSol: 0.6, valueAt: 60_000, valueFor: 'Q', activeId: 100 }, 100).held).toBeUndefined();
    expect(settledValue(prev, { valueSol: 0.6, valueAt: 4 * 60_000, valueFor: 'P', activeId: 100 }, 100).held).toBeUndefined();
    expect(settledValue(undefined, { valueSol: 0.6, valueAt: 0, valueFor: 'P' }, 100).valueSol).toBe(0.6);
  });
});
