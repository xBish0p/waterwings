import { AlertEntry, AlertRow, addAlert, sortAlerts } from './alerts';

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

  it('keeps different kinds, sources and positions apart', () => {
    let list = add([], 'pos1', at(0));
    list = add(list, 'pos1', at(0.5, { kind: 'close' }));
    list = add(list, 'pos1', at(0.6, { source: 'sell-off' }));
    list = add(list, 'pos2', at(0.7));
    expect(list.length).toBe(4);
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
