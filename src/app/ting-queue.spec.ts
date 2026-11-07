import { TING_REUSE_MS, TingDedupe, TingResult, backfillIds, checkOrder, isExpired, nextPoolLookup, withTimeout, heldMatch } from './ting-queue';

describe('one Ting check per pool or token at a time', () => {
  it('shares a running check with later alerts on the same token or pool', async () => {
    const d = new TingDedupe();
    let starts = 0;
    let finish!: (r: TingResult) => void;
    const start = () => {
      starts++;
      return new Promise<TingResult>((ok) => (finish = ok));
    };
    const a = d.run(['TOKEN'], 0, start);
    const b = d.run(['POOL', 'TOKEN'], 1000, start);
    expect(b.shared).toBeTrue();
    finish({ pool: 'POOL', call: 'Go' });
    expect((await a.result).call).toBe('Go');
    const rb = await b.result;
    expect(rb.call).toBe('Go');
    expect(rb.sharedFrom).toBe(0);
    expect(starts).toBe(1);
  });

  it('reuses a finished check within the window, then checks again', async () => {
    const d = new TingDedupe();
    let starts = 0;
    const start = async (): Promise<TingResult> => ({ pool: 'POOL', call: `Caution ${++starts}` });
    await d.run(['TOKEN'], 0, start).result;
    // Keyed by the pool it found, too.
    expect((await d.run(['POOL'], 60_000, start).result).call).toBe('Caution 1');
    expect((await d.run(['TOKEN'], TING_REUSE_MS + 1, start).result).call).toBe('Caution 2');
  });

  it('checks again after a failed check instead of reusing it', async () => {
    const d = new TingDedupe();
    let starts = 0;
    const start = async (): Promise<TingResult> => (++starts === 1 ? { note: 'No Meteora DLMM pool found' } : { pool: 'P', call: 'Skip' });
    await d.run(['T'], 0, start).result;
    expect((await d.run(['T'], 1000, start).result).call).toBe('Skip');
  });

  it('never leaves an alert waiting forever: a slow check frees the queue and fills in later', async () => {
    let slow = false;
    let finish!: (v: string) => void;
    const p = new Promise<string>((ok) => (finish = ok));
    const r = await withTimeout(p, 10, () => (slow = true));
    expect(r).toBeUndefined();
    expect(slow).toBeTrue();
    finish('done');
    expect(await p).toBe('done');
  });

  it('looks for a missing Meteora pool again at 2, 5, 10 and 20 minutes after the alert, then stops', () => {
    expect([0, 1, 2, 3].map((k) => nextPoolLookup(0, k)! / 60_000)).toEqual([2, 5, 10, 20]);
    expect(nextPoolLookup(0, 4)).toBeUndefined();
  });

  it('backfills the last hour of alerts that have no result, newest first, at most 10', () => {
    const now = 100 * 60_000;
    const alerts = Array.from({ length: 15 }, (_, i) => ({ id: i, t: now - i * 5 * 60_000 }));
    const results = new Map<number, unknown>([[1, {}]]);
    // 5-minute steps: alerts 0-11 are within the hour; 1 already has a result.
    expect(backfillIds(alerts, results, now)).toEqual([0, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });
});

describe('alerts about what you hold', () => {
  const holdings = [{ pool: 'POOL1', mint: 'MINT1' }, { pool: 'POOL2', mint: 'MINT2' }];

  it('matches an alert to the exact held pool first, then to a held token (another pool of it)', () => {
    expect(heldMatch([{ address: 'POOL2' }, { address: 'MINT1' }], holdings)).toEqual({ holding: holdings[1], samePool: true });
    expect(heldMatch([{ address: 'POOL9' }, { address: 'MINT1' }], holdings)).toEqual({ holding: holdings[0], samePool: false });
    expect(heldMatch([{ address: 'OTHER' }], holdings)).toBeUndefined();
  });

  it('the re-check window is adjustable, and a changed alert can force a fresh check', async () => {
    const d = new TingDedupe(15 * 60_000);
    let runs = 0;
    const start = async () => (runs++, { pool: 'P', call: 'Caution' });
    await d.run(['P'], 0, start).result;
    await d.run(['P'], 5 * 60_000, start).result;
    expect(runs).toBe(1);
    d.reuseMs = 2 * 60_000;
    await d.run(['P'], 5 * 60_000, start).result;
    expect(runs).toBe(2);
    d.forget(['P']);
    await d.run(['P'], 5 * 60_000 + 1, start).result;
    expect(runs).toBe(3);
  });
});

describe('alert expiry', () => {
  const MIN = 60_000;
  it('checks new alerts newest first and leaves out the ones past the cutoff (0 keeps all)', () => {
    const now = 1000 * MIN;
    const a = [{ id: 1, t: now - 13 * 60 * MIN }, { id: 2, t: now - 3 * MIN }, { id: 3, t: now - 1 * MIN }];
    const r = checkOrder(a, now, 5);
    expect(r.check.map((x) => x.id)).toEqual([3, 2]);
    expect(r.expired.map((x) => x.id)).toEqual([1]);
    expect(checkOrder(a, now, 0).check.map((x) => x.id)).toEqual([3, 2, 1]);
  });

  it('an alert expires if its turn comes after the cutoff', () => {
    expect(isExpired(0, 4 * MIN, 5)).toBeFalse();
    expect(isExpired(0, 6 * MIN, 5)).toBeTrue();
    expect(isExpired(0, 600 * MIN, 0)).toBeFalse();
  });

  it('the missed-while-closed pass uses the same cutoff', () => {
    const now = 1000 * MIN;
    const a = [{ id: 1, t: now - 30 * MIN }, { id: 2, t: now - 2 * MIN }];
    expect(backfillIds(a, new Map(), now, 10, 5)).toEqual([2]);
  });
});
