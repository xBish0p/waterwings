import { DEFAULT_THRESHOLDS } from '../models';
import { dayText, withKey, withThreshold } from './settings-edit';

describe('settings edits', () => {
  it('sets a threshold, and leaves them as they were for a value that is not a number', () => {
    const t = { ...DEFAULT_THRESHOLDS };
    expect(withThreshold(t, 'stBudget', 500).stBudget).toBe(500);
    expect(withThreshold(t, 'stBudget', NaN)).toBe(t);
    expect(withThreshold(t, 'stBudget', Infinity)).toBe(t);
  });

  it('trims a key', () => {
    const k = { jupiter: '', solanaTracker: '', solanaRpc: '', gmgn: '' };
    expect(withKey(k, 'gmgn', '  abc ')).toEqual({ ...k, gmgn: 'abc' });
  });

  it('writes a day as day and month, and a dash without one', () => {
    const s = new Date(2026, 9, 7, 12).getTime() / 1000;
    expect(dayText(s)).toBe(new Date(s * 1000).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }));
    expect(dayText(s)).toContain('7');
    expect(dayText(undefined)).toBe('–');
    expect(dayText(0)).toBe('–');
  });
});
