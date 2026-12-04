import { DestroyRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ChecksFeedStore, FeedSource } from './checks-feed.store';
import { JournalService } from './journal.service';
import { TingAlert, TingService } from './ting.service';
import { TingResult } from './ting-queue';
import { Prediction } from './learn';
import { PositionsStore } from './positions.store';

// Made-up pool and token strings, never real addresses.
const POOL = 'FakePoolA111111111111111111111111111111111';
const POOL_B = 'FakePoolB111111111111111111111111111111111';
const MINT = 'FakeMintA111111111111111111111111111111111';

const check = (id: string, t: number, extra: Record<string, unknown> = {}) =>
  ({ id, kind: 'check', t, key: POOL, pool: POOL, symbol: 'ABC-SOL', mint: MINT, verdict: 'Caution', calls: { quick: 'Caution', hold: 'Caution' }, plan: { depositSol: 1, bins: 60, shape: 'Spot', binStep: 100 }, ...extra }) as unknown as Prediction;

describe('ChecksFeedStore', () => {
  let store: ChecksFeedStore;
  let journal: JournalService;
  let ting: TingService;
  let results: Map<number, TingResult>;
  let queued: Set<number>;
  let exits: { kind: 'cluster'; level: string }[];
  let held: { pool: string; mint?: string }[];
  let destroyers: (() => void)[];
  const destroyRef = { onDestroy: (f: () => void) => (destroyers.push(f), () => undefined) } as unknown as DestroyRef;
  const source: FeedSource = {
    tingResults: () => results,
    tingPending: () => new Set(),
    bgQueued: () => queued,
    held: () => held,
    exitsOf: () => exits,
    alertName: (al) => ({ name: al.text }),
  };
  const alert = (id: number, t: number, text = 'XYZ'): TingAlert => ({ id, t, text, urls: [], addresses: [{ address: POOL_B, kind: 'pool', from: 'test' }] });

  beforeEach(() => {
    spyOn(window, 'fetch').and.callFake((async () => new Response('[]', { status: 200 })) as typeof fetch);
    for (const k of ['lp-close-advisor-checks', 'lp-close-advisor-seen-opens', 'lp-close-advisor-feed-age']) localStorage.removeItem(k);
    results = new Map();
    queued = new Set();
    exits = [];
    held = [];
    destroyers = [];
    store = TestBed.inject(ChecksFeedStore);
    journal = TestBed.inject(JournalService);
    ting = TestBed.inject(TingService);
    // The page clock (30 s ticks in the app) set to now, so ages read exactly.
    TestBed.inject(PositionsStore).clock.set(Date.now());
    store.start(source, destroyRef);
  });

  afterEach(() => {
    destroyers.forEach((f) => f());
    for (const k of ['lp-close-advisor-checks', 'lp-close-advisor-seen-opens', 'lp-close-advisor-feed-age']) localStorage.removeItem(k);
  });

  it('one row per token: the newest check leads, with the count of checks', () => {
    journal.predictions.set([check('c1', Date.now() - 60_000), check('c2', Date.now() - 120_000)]);
    expect(store.recentChecks().length).toBe(2);
    expect(store.feedRows().length).toBe(1);
    expect(store.feedRows()[0].latest.id).toBe('c1');
    expect(store.feedRows()[0].n).toBe(2);
    expect(store.feedRows()[0].sources?.counts).toEqual([{ source: 'you', n: 2 }]);
  });

  it('the list reaches back 3 days by default; 1d, 7d and All change it, remembered; pins never age out', () => {
    const DAY = 86_400_000;
    journal.predictions.set([check('old', Date.now() - 5 * DAY)]);
    expect(store.feedAge()).toBe('3d');
    expect(store.feedRows().length).toBe(0);
    expect(store.olderRows()).toBe(1);
    store.setFeedAge('7d');
    expect(store.feedRows().map((r) => r.latest.id)).toEqual(['old']);
    expect(store.olderRows()).toBe(0);
    expect(localStorage.getItem('lp-close-advisor-feed-age')).toBe('7d');
    store.setFeedAge('1d');
    expect(store.feedRows().length).toBe(0);
    store.togglePin(POOL);
    expect(store.feedRows().map((r) => r.latest.id)).toEqual(['old']);
  });

  it('skips sit inline in time order among the other rows', () => {
    const mk = (id: string, ago: number, skip: boolean, n: number) => check(id, Date.now() - ago, { key: `P${n}`, pool: `P${n}`, mint: `M${n}`, ...(skip ? { verdict: 'Skip', calls: { quick: 'Skip', hold: 'Skip' } } : {}) });
    journal.predictions.set([mk('a', 60_000, false, 1), mk('b', 120_000, true, 2), mk('c', 180_000, false, 3)]);
    expect(store.feedRows().map((r) => r.latest.id)).toEqual(['a', 'b', 'c']);
    expect(store.feedRows().map((r) => r.skip)).toEqual([false, true, false]);
  });

  it('plain Skip/Skip rows show inline under All and alone under Skips; a warning makes them not plain', () => {
    journal.predictions.set([check('s1', Date.now() - 60_000, { verdict: 'Skip', calls: { quick: 'Skip', hold: 'Skip' } })]);
    expect(store.feedRows().map((r) => r.skip)).toEqual([true]);
    store.feedFilter.set('skips');
    expect(store.feedRows().length).toBe(1);
    store.feedFilter.set('all');
    // A sell-off warning keeps it in view as a normal row.
    exits = [{ kind: 'cluster', level: 'close' }];
    journal.predictions.set([...journal.predictions()]);
    expect(store.feedRows().map((r) => r.skip)).toEqual([false]);
    expect(store.checkWarnings(store.feedRows()[0].latest)).toEqual(['Cluster selling']);
  });

  it('a held pool keeps a plain skip in view', () => {
    held = [{ pool: POOL }];
    journal.predictions.set([check('s1', Date.now() - 60_000, { verdict: 'Skip', calls: { quick: 'Skip', hold: 'Skip' } })]);
    expect(store.feedRows().length).toBe(1);
  });

  it('remove one row with Undo, saved under the same key', () => {
    journal.predictions.set([check('c1', Date.now() - 60_000), check('c2', Date.now() - 120_000)]);
    store.removeRow({ id: 'c1', symbol: 'ABC-SOL' });
    expect(store.feedRows().map((r) => r.latest.id)).toEqual(['c2']);
    expect(store.removedRow()).toEqual({ id: 'c1', symbol: 'ABC-SOL' });
    expect(JSON.parse(localStorage.getItem('lp-close-advisor-checks')!).hiddenIds).toEqual(['c1']);
    store.undoRemoveRow();
    expect(store.feedRows()[0].n).toBe(2);
    expect(store.removedRow()).toBeNull();
  });

  it("a pin saved before the sidebar lost its pin control is dropped, so it can't keep an old token in the window", () => {
    localStorage.setItem('lp-close-advisor-checks', JSON.stringify({ pinned: [POOL], hidden: {} }));
    TestBed.resetTestingModule();
    const fresh = TestBed.inject(ChecksFeedStore);
    expect(fresh.checkPrefs().pinned).toEqual([]);
    // What Corey saw: an old check of a once-pinned pool stays out under 1d.
    TestBed.inject(PositionsStore).clock.set(Date.now());
    TestBed.inject(JournalService).predictions.set([check('old', Date.now() - 5 * 86_400_000)]);
    fresh.setFeedAge('1d');
    expect(fresh.feedRows().length).toBe(0);
    expect(fresh.olderRows()).toBe(1);
  });

  it('pins and hides a pool, remembered', () => {
    journal.predictions.set([check('c1', Date.now() - 60_000)]);
    store.togglePin(POOL);
    expect(store.recentChecks()[0].pinned).toBeTrue();
    expect(JSON.parse(localStorage.getItem('lp-close-advisor-checks')!).pinned).toEqual([POOL]);
    store.removeChecks([POOL]);
    expect(store.recentChecks().length).toBe(0);
    expect(store.checkPrefs().pinned).toEqual([]);
  });

  it('Missed Opens: Open calls of the last day, one per token, until seen', () => {
    const open = { verdict: 'Go', calls: { quick: 'Go', hold: 'Caution' } };
    journal.predictions.set([check('o1', Date.now() - 60_000, open), check('o2', Date.now() - 120_000, open), check('c3', Date.now() - 30_000)]);
    expect(store.missedOpens().length).toBe(1);
    expect(store.missedOpens()[0].ids).toEqual(['o1', 'o2']);
    store.markOpensSeen(['o1', 'o2']);
    expect(store.missedOpens().length).toBe(0);
    expect(JSON.parse(localStorage.getItem('lp-close-advisor-seen-opens')!)).toEqual(['o1', 'o2']);
  });

  it('pending alerts: queued ones wait, the rest are not checked; a checked one folds into its check', () => {
    const now = Date.now();
    ting.status.set({ state: 'connected', enabled: true, alerts: [alert(1, now - 10_000, 'Waiting'), alert(2, now - 20_000, 'Unchecked'), alert(3, now - 70_000, 'Folded')] });
    queued = new Set([1]);
    results = new Map([[3, { pool: POOL, call: 'Caution' }]]);
    journal.predictions.set([check('c1', now - 60_000)]);
    const ps = store.pendingSummary();
    expect(ps.waiting).toBe(1);
    expect(ps.unchecked).toBe(1);
    expect(ps.firstUnchecked).toBe(2);
    expect(store.foldedOf('c1').map((a) => a.id)).toEqual([3]);
    expect(store.feedRows()[0].sources?.counts.map((c) => c.source).sort()).toEqual(['ting', 'you']);
  });

  it('calls in words: one when Quick and Hold agree, both when they differ', () => {
    expect(store.callText(check('a', 0))).toEqual({ text: 'Wait', tone: 'watch' });
    expect(store.callText(check('b', 0, { verdict: 'Go', calls: { quick: 'Go', hold: 'Caution' } }))).toEqual({ text: 'Open · Wait', tone: 'hold' });
    expect(store.callText(check('c', 0, { verdict: 'Skip', calls: { quick: 'Skip', hold: 'Skip' } }))).toEqual({ text: 'Skip', tone: 'muted' });
    expect(store.markWord('✓')).toBe('right');
    expect(store.markWord('~')).toBe('pending');
  });

  it('no replay yet: marks are pending and the tip says too early', () => {
    const p = check('c1', TestBed.inject(PositionsStore).clock() - 60_000);
    expect(store.quickMark(p)).toBe('~');
    expect(store.holdMark(p)).toBe('~');
    expect(store.bestMark(p)).toBe('~');
    expect(store.recentTip({ latest: p, count: 1 }).split('\n')).toEqual(['ABC-SOL: Quick Wait, Hold Wait', '1m ago', '100 bin · 1 SOL · 60 bins · Spot', 'Too early to tell.']);
  });

  it('re-checks queue in order and count down as App takes them', () => {
    store.queueRecheck({ latest: check('a', 0) });
    store.queueRecheck({ latest: check('b', 0) });
    expect(store.queuedRecheck()).toBe(2);
    expect(store.nextRecheck()?.latest.id).toBe('a');
    expect(store.queuedRecheck()).toBe(1);
  });

  it('check log: shows a pool, opens rows, and resets them for another pool', () => {
    journal.predictions.set([check('c1', Date.now() - 60_000)]);
    store.showLog(POOL, MINT);
    expect(store.checkLogRows().map((p) => p.id)).toEqual(['c1']);
    store.toggleLogRow('c1');
    expect(store.logOpen().has('c1')).toBeTrue();
    store.showLog(POOL_B, undefined);
    expect(store.logOpen().size).toBe(0);
  });

  it('timelines open and close per row', () => {
    store.toggleTimeline('c1');
    expect(store.timelineOpen().has('c1')).toBeTrue();
    store.toggleTimeline('c1');
    expect(store.timelineOpen().has('c1')).toBeFalse();
  });

  it('short ages in one word', () => {
    const now = TestBed.inject(PositionsStore).clock();
    expect(store.shortAge(now - 5 * 60_000)).toBe('5m');
    expect(store.shortAge(now - 3 * 3600_000)).toBe('3h');
    expect(store.shortAge(now - 3 * 86_400_000)).toBe('3d');
  });

  it('start sets a 10-minute replay timer, cleared on destroy', () => {
    expect(destroyers.length).toBe(1);
  });
});
