import { DEFAULT_FEED_AGE, FeedAlert, FeedResult, feedAgeOf, withSkips, withinAge, foldAlerts, groupByToken, keepRow, nowOrder, oneSkipPerToken, plainSkip, timeline, timelineSummary, sourceTally } from './pools-feed';

const MIN = 60_000;
const T = 1_800_000_000_000;
const alert = (id: number, t: number, source: FeedAlert['source'] = 'ting'): FeedAlert => ({ id, t, source, name: `A${id}` });

describe('Pools card folding', () => {
  const checks = [
    { id: 'c1', t: T + 1 * MIN, pool: 'P1', mint: 'M1' },
    { id: 'c2', t: T + 30 * MIN, pool: 'P1', mint: 'M1' },
    { id: 'c3', t: T + 2 * MIN, pool: 'P2', mint: 'M2' },
  ];

  it('folds an alert into the check it started, and a shared alert into the check it reused', () => {
    const results = new Map<number, FeedResult>([
      [1, { pool: 'P1', call: 'Caution' }],
      // Came in later, shared the check that started at T.
      [2, { pool: 'P1', call: 'Caution', sharedFrom: T }],
      [3, { pool: 'P1', call: 'Skip' }],
    ]);
    const { byCheck, pending } = foldAlerts(checks, [alert(1, T), alert(2, T + 5 * MIN, 'call'), alert(3, T + 29 * MIN, 'smartlp')], results, new Set(), new Set());
    expect(byCheck.get('c1')!.map((a) => [a.id, a.shared])).toEqual([[1, false], [2, true]]);
    expect(byCheck.get('c2')!.map((a) => a.id)).toEqual([3]);
    expect(byCheck.get('c3')).toBeUndefined();
    expect(pending).toEqual([]);
  });

  it('lists alerts without a check as pending: running, waiting, retrying, failed, never checked', () => {
    const results = new Map<number, FeedResult>([
      [11, { pending: true }],
      [13, { noPool: { tries: 1, retryAt: T + 10 * MIN } }],
      [14, { noPool: { tries: 4 }, note: 'No Meteora DLMM pool for this token (looked for 20 minutes).' }],
      [15, { note: "Couldn't check this alert: timeout" }],
    ]);
    const as = [alert(10, T), alert(11, T + 1), alert(12, T + 2), alert(13, T + 3), alert(14, T + 4), alert(15, T + 5), alert(16, T + 6)];
    const { pending } = foldAlerts(checks, as, results, new Set([10]), new Set([12]));
    const state = new Map(pending.map((l) => [l.alert.id, l.state]));
    expect([...state]).toEqual([[10, 'running'], [11, 'running'], [12, 'waiting'], [13, 'retrying'], [14, 'failed'], [15, 'failed'], [16, 'unchecked']]);
    expect(pending.find((l) => l.alert.id === 13)!.retryAt).toBe(T + 10 * MIN);
    // The Now strip: running first, then waiting, retrying, failed, never checked.
    expect(nowOrder(pending).map((l) => l.state)).toEqual(['running', 'running', 'waiting', 'retrying', 'failed', 'failed', 'unchecked']);
  });

  it('an alert about a held pool is neither folded nor pending (it is on the position card)', () => {
    const { byCheck, pending } = foldAlerts([], [alert(1, T)], new Map([[1, { heldSkip: true, pool: 'P1' }]]), new Set(), new Set());
    expect(byCheck.size).toBe(0);
    expect(pending).toEqual([]);
  });

  it('a checked alert whose check is no longer listed is not shown as pending', () => {
    const { byCheck, pending } = foldAlerts([], [alert(1, T)], new Map([[1, { pool: 'P9', call: 'Go' }]]), new Set(), new Set());
    expect(byCheck.size).toBe(0);
    expect(pending).toEqual([]);
  });

  it('keeps one row per check: an Open is never merged away, and the filters pick rows', () => {
    const rows = [
      { source: 'ting' as const, folded: 3, open: false, pinned: false },
      { source: undefined, folded: 0, open: true, pinned: false },
      { source: undefined, folded: 1, open: false, pinned: true },
      { source: 'smartlp' as const, folded: 1, open: true, pinned: false },
    ];
    expect(rows.filter((r) => keepRow(r, 'all')).length).toBe(4);
    expect(rows.filter((r) => keepRow(r, 'opens')).length).toBe(2);
    expect(rows.filter((r) => keepRow(r, 'mine')).length).toBe(2);
    // A hand check that an alert reused counts as an alert row too.
    expect(rows.filter((r) => keepRow(r, 'alerts')).length).toBe(3);
    expect(rows.filter((r) => keepRow(r, 'pinned')).length).toBe(1);
  });

  it('shows the whole timeline of a pool or token, with counts and how the call moved', () => {
    const results = new Map<number, FeedResult>([[1, { pool: 'P1', call: 'Caution' }], [2, { note: 'failed' }]]);
    const tokens = new Map([[1, ['P1']], [2, ['M1']], [3, ['M9']]]);
    const items = timeline('P1', 'M1', checks, [alert(1, T), alert(2, T + 40 * MIN), alert(3, T + 41 * MIN)], results, tokens);
    expect(items.map((i) => (i.kind === 'alert' ? `a${i.alert.id}` : i.check.id))).toEqual(['a2', 'c2', 'c1', 'a1']);
    const calls: Record<string, string> = { c1: 'Wait', c2: 'Skip' };
    expect(timelineSummary(items, (id) => calls[id])).toBe('2 alerts · 2 checks · Wait → Skip');
  });
});

describe('plain skips', () => {
  const base = { calls: { quick: 'Skip', hold: 'Skip' }, verdict: 'Skip', smartLp: false, pinned: false, held: false, warning: false };
  it('groups only Skip/Skip checks with nothing to keep them in view', () => {
    expect(plainSkip(base)).toBeTrue();
    expect(plainSkip({ ...base, calls: { quick: 'Skip', hold: 'Caution' } })).toBeFalse();
    expect(plainSkip({ ...base, calls: { quick: 'Go', hold: 'Skip' } })).toBeFalse();
    expect(plainSkip({ ...base, smartLp: true })).toBeFalse();
    expect(plainSkip({ ...base, pinned: true })).toBeFalse();
    expect(plainSkip({ ...base, held: true })).toBeFalse();
    expect(plainSkip({ ...base, warning: true })).toBeFalse();
    expect(plainSkip({ ...base, calls: undefined, verdict: 'Skip' })).toBeTrue();
  });
  it('the Skips filter lists them; others treat them as usual', () => {
    expect(keepRow({ folded: 0, open: false, pinned: false, skip: true }, 'skips')).toBeTrue();
    expect(keepRow({ folded: 0, open: false, pinned: false, skip: false }, 'skips')).toBeFalse();
    expect(keepRow({ folded: 0, open: false, pinned: false, skip: true }, 'all')).toBeTrue();
  });
});

describe('repeat skips', () => {
  it('keeps the newest Skip of a token that only ever got Skips; tokens with another call keep every row', () => {
    const rows = [
      { k: 'A', skip: true, t: 3 },
      { k: 'B', skip: true, t: 2 },
      { k: 'A', skip: true, t: 1 },
      { k: 'B', skip: false, t: 0 },
      { k: 'B', skip: true, t: -1 },
    ];
    const out = oneSkipPerToken(rows, (r) => r.k, (r) => r.skip, (k) => k === 'A');
    expect(out.map((r) => r.t)).toEqual([3, 2, 0, -1]);
  });
});

describe('one row per token', () => {
  it('the newest check leads, the rest are counted, and an earlier Open is kept', () => {
    const rows = [
      { k: 'A', call: 'Skip', t: 3 },
      { k: 'B', call: 'Wait', t: 2 },
      { k: 'A', call: 'Open', t: 1 },
      { k: 'A', call: 'Wait', t: 0 },
    ];
    const g = groupByToken(rows, (r) => r.k, (r) => r.call === 'Open');
    expect(g.map((x) => [x.row.t, x.all.length, x.open?.t])).toEqual([[3, 3, 1], [2, 1, undefined]]);
  });
});

describe('expired alerts', () => {
  it('an unchecked alert older than the cutoff is expired, not "not checked", and sorts last', () => {
    const now = 100 * MIN;
    const al = (id: number, t: number): FeedAlert => ({ id, t, source: 'ting', name: 'A' + id });
    const { pending } = foldAlerts([], [al(1, now - 600 * MIN), al(2, now - 2 * MIN), al(3, now - 1 * MIN)], new Map(), new Set(), new Set([3]), now - 5 * MIN);
    expect(nowOrder(pending).map((l) => [l.alert.id, l.state])).toEqual([[3, 'waiting'], [2, 'unchecked'], [1, 'expired']]);
  });
});

describe('alert sources per token', () => {
  const H = 3_600_000;
  const now = 30 * H;
  it('counts every alert in the timeline, folded or not, plus your checks (BAWSAQ: 3 Ting, 3 LP Army, 1 Smart LP)', () => {
    const e = (kind: 'alert' | 'check', h: number, source: 'ting' | 'call' | 'smartlp' | 'you') => ({ kind, t: now - h * H, source });
    const t = sourceTally(
      [
        e('check', 19, 'ting'), e('alert', 19, 'ting'), e('alert', 19, 'call'),
        e('check', 21, 'ting'), e('alert', 21, 'ting'), e('alert', 21, 'call'),
        e('alert', 23, 'smartlp'),
        e('check', 25, 'ting'), e('alert', 25, 'ting'), e('alert', 25, 'call'),
        e('check', 26, 'you'),
      ],
      now,
      6 * H,
    );
    expect(t.counts).toEqual([
      { source: 'ting', n: 3 },
      { source: 'call', n: 3 },
      { source: 'smartlp', n: 1 },
      { source: 'you', n: 1 },
    ]);
    // All older than 6 h: no green outline.
    expect(t.recent).toBe(0);
  });

  it('counts an alert-started check whose alert is gone, and marks two different recent sources', () => {
    const t = sourceTally([{ kind: 'check', t: now - H, source: 'ting' }, { kind: 'alert', t: now - 2 * H, source: 'smartlp' }], now, 6 * H);
    expect(t.counts).toEqual([{ source: 'ting', n: 1 }, { source: 'smartlp', n: 1 }]);
    expect(t.recent).toBe(2);
  });

  it('three Ting alerts are still one source', () => {
    const t = sourceTally([0, 1, 2].map((i) => ({ kind: 'alert' as const, t: now - i * H, source: 'ting' as const })), now, 6 * H);
    expect(t.recent).toBe(1);
    expect(t.counts).toEqual([{ source: 'ting', n: 3 }]);
  });
});

describe('Pools list age window', () => {
  const DAY = 86_400_000;
  it('keeps tokens whose latest activity is inside the window, and pinned ones always', () => {
    expect(withinAge(T - 2 * DAY, T, '3d', false)).toBeTrue();
    expect(withinAge(T - 3 * DAY, T, '3d', false)).toBeTrue();
    expect(withinAge(T - 3 * DAY - 1, T, '3d', false)).toBeFalse();
    expect(withinAge(T - 2 * DAY, T, '1d', false)).toBeFalse();
    expect(withinAge(T - 6 * DAY, T, '7d', false)).toBeTrue();
    expect(withinAge(T - 90 * DAY, T, 'all', false)).toBeTrue();
    expect(withinAge(T - 90 * DAY, T, '1d', true)).toBeTrue();
  });
  it('defaults to 3 days, and falls back to it for a missing or unknown saved value', () => {
    expect(DEFAULT_FEED_AGE).toBe('3d');
    expect(feedAgeOf(null)).toBe('3d');
    expect(feedAgeOf('30d')).toBe('3d');
    expect(feedAgeOf('7d')).toBe('7d');
    expect(feedAgeOf('all')).toBe('all');
  });
  it('opened skips sit in time order among the other rows', () => {
    const r = (id: string, t: number, lastAt?: number) => ({ id, latest: { t }, lastAt });
    const rows = [r('a', T, T + 50 * MIN), r('c', T - 40 * MIN)];
    const skipped = [r('b', T - 10 * MIN, T + 20 * MIN), r('d', T - 60 * MIN)];
    expect(withSkips(rows, skipped).map((x) => x.id)).toEqual(['a', 'b', 'c', 'd']);
  });
});
