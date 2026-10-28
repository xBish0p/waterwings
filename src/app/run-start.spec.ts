import { mergeRunStart } from './run-start';

describe('HawkFi run start', () => {
  const h = 3_600_000;
  it('keeps the earliest known start while the holding stays in the pool (a short chain after a rebalance)', () => {
    // Known since 4h ago; after a rebalance the chain only reached the new position (now).
    expect(mergeRunStart(0, 4 * h, true)).toBe(0);
    expect(mergeRunStart(0, undefined, true)).toBe(0);
  });

  it('takes an earlier start when the chain finds one', () => {
    expect(mergeRunStart(4 * h, 1 * h, true)).toBe(1 * h);
  });

  it('starts fresh when the holding had left the pool', () => {
    expect(mergeRunStart(0, 4 * h, false)).toBe(4 * h);
    expect(mergeRunStart(undefined, 4 * h, true)).toBe(4 * h);
  });
});
