import { TestBed } from '@angular/core/testing';
import { TrackRecordStore } from './track-record.store';
import { JournalService } from './journal.service';
import { ChecksFeedStore } from './checks-feed.store';
import { PoolCheckService } from './pool-check.service';
import { MIN_EXAMPLES, PRIOR, Prediction, weightRanking } from './learn';
import { Mark } from './poolcheck';

// Made-up pool strings, never real addresses.
const check = (id: string, verdict: string, extra: Record<string, unknown> = {}) =>
  ({ id, kind: 'check', t: 1_000, key: `FakePool${id}`, pool: `FakePool${id}`, symbol: 'ABC-SOL', verdict, plan: { depositSol: 1, bins: 60, shape: 'Spot', binStep: 100 }, ...extra }) as unknown as Prediction;

describe('TrackRecordStore', () => {
  let store: TrackRecordStore;
  let journal: JournalService;
  // Marks by check id: overall (24h/4h), Quick (20 min) and Hold (4h).
  let best: Record<string, Mark>;
  let quick: Record<string, Mark>;
  let hold: Record<string, Mark>;

  beforeEach(() => {
    spyOn(window, 'fetch').and.callFake((async () => new Response('[]', { status: 200 })) as typeof fetch);
    best = {};
    quick = {};
    hold = {};
    const feed = TestBed.inject(ChecksFeedStore);
    spyOn(feed, 'bestMark').and.callFake((p) => best[p.id] ?? '~');
    spyOn(feed, 'quickMark').and.callFake((p) => quick[p.id] ?? '~');
    spyOn(feed, 'holdMark').and.callFake((p) => hold[p.id] ?? '~');
    store = TestBed.inject(TrackRecordStore);
    journal = TestBed.inject(JournalService);
  });

  it('pct: rounded share, or a dash when nothing is scored', () => {
    expect(store.pct(2, 3)).toBe('67%');
    expect(store.pct(0, 4)).toBe('0%');
    expect(store.pct(0, 0)).toBe('–');
  });

  it('checkAccuracy counts every check by its verdict; unscored ones are left out', () => {
    journal.predictions.set([
      check('a', 'Go'),
      check('b', 'Go'),
      check('c', 'Skip'),
      check('d', 'Caution'),
      check('e', 'Odd'),
      { ...check('f', 'Go'), kind: 'position' } as unknown as Prediction,
    ]);
    best = { a: '✓', b: '✗', c: '✓', e: '✓', f: '✓' };
    expect(store.checkAccuracy()).toEqual({ Go: { right: 1, total: 2 }, Caution: { right: 0, total: 0 }, Skip: { right: 1, total: 1 } });
  });

  it('Ting and Smart LP rows count only checks started by that source', () => {
    journal.predictions.set([
      check('t1', 'Go', { plan: { depositSol: 1, bins: 60, shape: 'Spot', binStep: 100, source: 'ting' } }),
      check('t2', 'Skip', { plan: { depositSol: 1, bins: 60, shape: 'Spot', binStep: 100, source: 'ting' } }),
      check('s1', 'Go', { plan: { depositSol: 1, bins: 60, shape: 'Spot', binStep: 100, source: 'smartlp' } }),
      check('u1', 'Go'),
    ]);
    best = { t1: '✓', t2: '✗', s1: '✗', u1: '✓' };
    expect(store.tingAccuracy()).toEqual({ Go: { right: 1, total: 1 }, Caution: { right: 0, total: 0 }, Skip: { right: 0, total: 1 } });
    expect(store.smartAccuracy()).toEqual({ Go: { right: 0, total: 1 }, Caution: { right: 0, total: 0 }, Skip: { right: 0, total: 0 } });
    expect(store.checkAccuracy()['Go']).toEqual({ right: 2, total: 3 });
  });

  it('horizonAccuracy scores Quick and Hold calls separately, over checks with both calls', () => {
    journal.predictions.set([
      check('a', 'Go', { calls: { quick: 'Go', hold: 'Caution' } }),
      check('b', 'Skip', { calls: { quick: 'Skip', hold: 'Skip' } }),
      check('c', 'Go', { calls: { quick: 'Go', hold: 'Go' } }),
      check('old', 'Go'),
    ]);
    quick = { a: '✓', b: '✗', old: '✓' };
    hold = { a: '✗', b: '✓', c: '✓' };
    const ha = store.horizonAccuracy();
    expect(ha.checks).toBe(3);
    expect(ha.quick).toEqual({ Go: { right: 1, total: 1 }, Caution: { right: 0, total: 0 }, Skip: { right: 0, total: 1 } });
    expect(ha.hold).toEqual({ Go: { right: 1, total: 1 }, Caution: { right: 0, total: 1 }, Skip: { right: 1, total: 1 } });
  });

  it('shapeRecord is the Pool check one', () => {
    expect(store.shapeRecord).toBe(TestBed.inject(PoolCheckService).shapeRecord);
  });

  it('topWeights: the learned model’s five strongest signals, none while hand-set', () => {
    journal.state.set({});
    expect(store.topWeights()).toEqual([]);
    journal.state.set({ model: PRIOR, examples: MIN_EXAMPLES });
    expect(store.topWeights()).toEqual(weightRanking(PRIOR).slice(0, 5));
    expect(store.minExamples).toBe(MIN_EXAMPLES);
  });

  it('Reset learning needs a second click', async () => {
    const reset = spyOn(journal, 'resetLearning').and.resolveTo();
    await store.resetLearning();
    expect(store.confirmReset()).toBeTrue();
    expect(reset).not.toHaveBeenCalled();
    await store.resetLearning();
    expect(store.confirmReset()).toBeFalse();
    expect(reset).toHaveBeenCalledTimes(1);
  });

  it('Export journal downloads the journal as dated JSON', () => {
    spyOn(journal, 'exportJson').and.returnValue('{"predictions":[]}');
    const create = spyOn(URL, 'createObjectURL').and.returnValue('blob:fake');
    const revoke = spyOn(URL, 'revokeObjectURL');
    const click = spyOn(HTMLAnchorElement.prototype, 'click');
    store.exportJournal();
    expect(create).toHaveBeenCalledTimes(1);
    const clicked = click.calls.mostRecent().object as HTMLAnchorElement;
    expect(clicked.download).toBe(`lp-advisor-journal-${new Date().toISOString().slice(0, 10)}.json`);
    expect(clicked.href).toBe('blob:fake');
    expect(revoke).toHaveBeenCalledWith('blob:fake');
  });
});
