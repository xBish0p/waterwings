import { AlertEntry, AlertRow, addAlert, repeatsReason, sortAlerts, withoutFirstSeen } from './alerts';

describe('addAlert', () => {
  const at = (min: number, over: Partial<AlertEntry> = {}): AlertEntry => ({ t: min * 60_000, kind: 'fading', title: 'Fading', body: '', ...over });
  let id = 0;
  const add = (list: AlertRow[], key: string, e: AlertEntry) => addAlert(list, ++id, key, e);

  it('merges a repeat for the same position and kind within two minutes', () => {
    let list = add([], 'pos1', at(0));
    list = add(list, 'pos1', at(1.5));
    expect(list.length).toBe(1);
    expect(list[0].count).toBe(2);
    expect(list[0].t).toBe(1.5 * 60_000);
    expect(list[0].earlier.map((e) => e.t)).toEqual([0]);
  });

  it('measures the window from the row\'s latest alert', () => {
    let list = add([], 'pos1', at(0));
    list = add(list, 'pos1', at(2));
    list = add(list, 'pos1', at(4));
    expect(list.length).toBe(1);
    expect(list[0].count).toBe(3);
  });

  it('gives a repeat more than two minutes later a row of its own', () => {
    let list = add([], 'pos1', at(0));
    list = add(list, 'pos1', at(2.5));
    expect(list.length).toBe(2);
    expect(list.map((a) => a.count)).toEqual([1, 1]);
    expect(list[0].t).toBe(2.5 * 60_000);
  });

  it('keeps different sources, positions and opportunities apart', () => {
    let list = add([], 'pos1', at(0));
    list = add(list, 'pos1', at(0.5, { kind: 'returning' }));
    list = add(list, 'pos1', at(0.6, { source: 'sell-off' }));
    list = add(list, 'pos2', at(0.7));
    expect(list.length).toBe(4);
  });

  it('makes one escalating warning one row at its highest level (Fading, Close soon, Close)', () => {
    let list = add([], 'pos1', at(0, { kind: 'fading', title: 'Volume fading' }));
    list = add(list, 'pos1', at(0.3, { kind: 'close-soon', title: 'Close soon' }));
    list = add(list, 'pos1', at(0.6, { kind: 'close', title: 'Close' }));
    expect(list.length).toBe(1);
    expect(list[0].latestKind).toBe('close');
    expect(list[0].count).toBe(3);
    // A milder warning straight after doesn't downgrade it.
    list = add(list, 'pos1', at(1, { kind: 'fading', title: 'Volume fading' }));
    expect(list.length).toBe(1);
    expect(list[0].latestKind).toBe('close');
    expect(list[0].title).toBe('Close');
  });
});

describe('sortAlerts', () => {
  const at = (min: number, over: Partial<AlertEntry> = {}): AlertEntry => ({ t: min * 60_000, kind: 'fading', title: '', body: '', ...over });
  let id = 100;
  const add = (list: AlertRow[], key: string, e: AlertEntry) => addAlert(list, ++id, key, e);

  it('puts a newer Watch above an older Close', () => {
    let list = add([], 'pos1', at(0, { kind: 'close' }));
    list = add(list, 'pos2', at(5, { kind: 'watch' }));
    expect(sortAlerts(list).map((a) => a.kind)).toEqual(['watch', 'close']);
  });

  it('moves a merged row with a fresh repeat to the top', () => {
    let list = add([], 'pos1', at(0));
    list = add(list, 'pos2', at(1, { kind: 'close' }));
    list = add(list, 'pos1', at(1.5));
    expect(sortAlerts(list).map((a) => a.key)).toEqual(['pos1', 'pos2']);
  });
});

describe('repeatsReason', () => {
  const reason = 'All positions are out of range, price below the range and earning no fees (first seen 24.0h ago). Close or re-range.';
  const al = (body: string, over: Partial<AlertRow> = {}) => ({ body, title: 'Close A-SOL', latestKind: 'close' as const, source: undefined, ...over });

  it('treats the alert raised from the reason above as a repeat', () => {
    expect(repeatsReason(al('All positions are out of range, price below the range and earning no fees (first seen 23.5h ago). Close or re-range.'), reason, 'Close')).toBeTrue();
    expect(repeatsReason(al('All positions are out of range, price below the range and earning no fees. Close or re-range'), reason, 'Close')).toBeTrue();
  });

  it('keeps alerts that add something: another cause, a sell-off or Ting', () => {
    expect(repeatsReason(al('Volume leaving (last 5 min at 13% of the 30-min pace) and sellers outweigh buyers.'), reason, 'Close')).toBeFalse();
    expect(repeatsReason(al(reason, { source: 'sell-off' }), reason, 'Close')).toBeFalse();
    expect(repeatsReason(al(reason, { source: 'ting' }), reason, 'Close')).toBeFalse();
    expect(repeatsReason(al('Volume fading (last 5 min at 40% of the 30-min pace).', { latestKind: 'fading' }), 'Volume fading (last 5 min at 40% of the 30-min pace) and more', 'Watch')).toBeFalse();
  });
});

describe('withoutFirstSeen', () => {
  it('drops the first-seen note only', () => {
    expect(withoutFirstSeen('All positions are out of range (first seen 24.0h ago). Close or re-range.')).toBe('All positions are out of range. Close or re-range.');
    expect(withoutFirstSeen('Volume fading.')).toBe('Volume fading.');
  });
});
