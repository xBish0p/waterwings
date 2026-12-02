import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { RecordTab } from './record-tab';
import { JournalService } from '../journal.service';
import { SettingsService } from '../settings.service';
import { TrackRecordStore } from '../track-record.store';

const tally = (right: number, total: number) => ({ Go: { right, total }, Caution: { right: 0, total: 0 }, Skip: { right: 0, total: 0 } });

function make(where: 'server' | 'browser' | 'unavailable', weights: { name: string; weight: number }[] = []) {
  const journal = {
    where: signal(where),
    predictions: signal([{}, {}]),
    record: signal({ closeCorrect: 3, closeCalls: 4, brier4h: 0.2 }),
    byHorizon: signal([{ label: 'Likely', cells: [{ h: 1, recovered: 1, count: 2 }] }]),
    entryModels: signal({ quick: { n: 5, active: false }, hold: { n: 40, active: true } }),
    activeModel: signal(undefined),
    activeModel15: signal(undefined),
    state: signal({ examples: 0, examples15: 0 }),
    scoredCount: signal(7),
    scoredCount15: signal(2),
    error: signal(''),
  };
  const store = {
    horizonAccuracy: signal({ quick: tally(2, 3), hold: tally(1, 2), checks: 5 }),
    checkAccuracy: signal(tally(4, 6)),
    tingAccuracy: signal(tally(0, 0)),
    smartAccuracy: signal(tally(1, 1)),
    shapeRecord: signal({ right: 1, scored: 2, waiting: 1 }),
    pct: (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : '–'),
    minExamples: 30,
    topWeights: signal(weights),
    confirmReset: signal(false),
    resetLearning: jasmine.createSpy('resetLearning').and.resolveTo(),
    exportJournal: jasmine.createSpy('exportJournal'),
  };
  const settings = { thresholds: signal({ recoverPct: 0 }) };
  TestBed.configureTestingModule({
    providers: [
      { provide: JournalService, useValue: journal },
      { provide: TrackRecordStore, useValue: store },
      { provide: SettingsService, useValue: settings },
    ],
  });
  const f = TestBed.createComponent(RecordTab);
  f.detectChanges();
  const el = f.nativeElement as HTMLElement;
  const headings = () => [...el.querySelectorAll('h2')].map((h) => h.textContent?.trim());
  return { f, el, store, headings };
}

describe('Track record tab', () => {
  it('says the journal is unavailable and shows no sections', () => {
    const { el, headings } = make('unavailable');
    expect(el.textContent).toContain('Journal unavailable.');
    expect(headings()).toEqual([]);
  });

  it('shows the calls, recovery and learning sections with their numbers', () => {
    const { el, headings } = make('server', [{ name: 'volume', weight: 0.5 }]);
    expect(headings()).toEqual(['How the calls did', 'Recovery outlook on held positions', 'How it learns']);
    const rows = [...el.querySelectorAll('app-calls-record tbody tr')].map((r) => [...r.querySelectorAll('td')].map((d) => d.textContent?.trim()));
    expect(rows[0]).toEqual(['Quick', '2/3', '0/0', '0/0', '20 min, TP/SL count']);
    expect(rows[2].slice(0, 2)).toEqual(['All checks', '4/6']);
    expect(el.textContent).toContain('5 checks with both calls · 2 predictions journaled');
    expect(el.textContent).toContain('75%');
    expect(el.textContent).toContain('1 waiting');
    expect(el.querySelector('app-recovery-record td[title="1 of 2 recovered"]')?.textContent).toContain('50%');
    expect(el.textContent).toContain('hand-set, learning 7/30');
    expect(el.textContent).toContain('Pool checks, Hold:40/30');
    expect(el.textContent).toContain('averaged in');
    expect(el.textContent).toContain('Strongest signals now:');
    expect(el.textContent).toContain('data/predictions.jsonl');
  });

  it('Reset learning and Export journal go to the store', () => {
    const { el, store } = make('browser');
    const btn = (t: string) => [...el.querySelectorAll('button')].find((b) => b.textContent?.trim() === t)!;
    btn('Reset learning').click();
    btn('Export journal').click();
    expect(store.resetLearning).toHaveBeenCalled();
    expect(store.exportJournal).toHaveBeenCalled();
    expect(el.textContent).toContain('this browser only');
  });
});
