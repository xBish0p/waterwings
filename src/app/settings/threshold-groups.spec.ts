import { DEFAULT_THRESHOLDS } from '../models';
import { THRESHOLD_FIELDS, THRESHOLD_GROUPS, thresholdGroups } from './threshold-groups';

describe('threshold groups', () => {
  it('has the Settings boxes in order, only the first open', () => {
    expect(THRESHOLD_GROUPS.map((g) => g.title)).toEqual(['Alerts and refresh', 'Entry: Quick and Hold calls', 'Exit: SL and sell-offs', 'Close rules for open positions', 'Advanced']);
    expect(THRESHOLD_GROUPS.map((g) => g.open)).toEqual([true, false, false, false, false]);
  });

  it('shows every field once, each a real threshold', () => {
    const shown = THRESHOLD_GROUPS.flatMap((g) => g.fields.map((f) => f.key));
    expect(shown.length).toBe(THRESHOLD_FIELDS.length);
    expect(new Set(shown).size).toBe(shown.length);
    for (const k of shown) expect(k in DEFAULT_THRESHOLDS).withContext(k).toBeTrue();
  });

  it('puts fields no box lists under Advanced, in their own order', () => {
    const groups = thresholdGroups([{ key: 'stBudget', label: 'x', unit: '' }, { key: 'refreshSeconds', label: 'y', unit: '' }]);
    expect(groups[0].fields.map((f) => f.key)).toEqual(['refreshSeconds']);
    expect(groups[4].fields.map((f) => f.key)).toEqual(['stBudget']);
  });
});
