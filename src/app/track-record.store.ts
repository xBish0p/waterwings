import { Injectable, computed, inject, signal } from '@angular/core';
import { JournalService } from './journal.service';
import { ChecksFeedStore } from './checks-feed.store';
import { PoolCheckService } from './pool-check.service';
import { MIN_EXAMPLES, weightRanking } from './learn';

/** Right / scored, per call. */
export type CallTally = Record<string, { right: number; total: number }>;

const blank = (): CallTally => ({ Go: { right: 0, total: 0 }, Caution: { right: 0, total: 0 }, Skip: { right: 0, total: 0 } });

/**
 * The Track record tab: how the Pool check calls did (per horizon, overall, and for checks started by
 * a Ting or Smart LP alert), the shape-suggestion record, what the learning is doing, and the Reset
 * learning / Export journal buttons. Marks come from the checks feed's replays; App keeps one-line
 * aliases so its template stays as it was.
 */
@Injectable({ providedIn: 'root' })
export class TrackRecordStore {
  private readonly journal = inject(JournalService);
  private readonly feed = inject(ChecksFeedStore);
  private readonly pc = inject(PoolCheckService);

  /** "63%", or "–" when nothing is scored. */
  readonly pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : '–');

  /** Logged shape-switch suggestions, scored 4h later on real candles (pool-check.service.ts). */
  readonly shapeRecord = this.pc.shapeRecord;

  /** Hit rate per horizon and call, over checks that have both calls and have reached that horizon. */
  readonly horizonAccuracy = computed(() => {
    const out = { quick: blank(), hold: blank(), checks: 0 };
    for (const p of this.journal.checkRows() as any[]) {
      if (!p.calls) continue;
      out.checks++;
      for (const [k, m] of [['quick', this.feed.quickMark(p)], ['hold', this.feed.holdMark(p)]] as const) {
        const call = p.calls[k];
        if (m === '~' || !out[k][call]) continue;
        out[k][call].total++;
        if (m === '✓') out[k][call].right++;
      }
    }
    return out;
  });

  /** Every check's verdict, judged at 24h once reached, else at 4h. */
  readonly checkAccuracy = computed(() => {
    const out = blank();
    for (const p of this.journal.checkRows()) {
      const m = this.feed.bestMark(p);
      if (m === '~' || !out[p.verdict]) continue;
      out[p.verdict].total++;
      if (m === '✓') out[p.verdict].right++;
    }
    return out;
  });

  readonly tingAccuracy = computed(() => this.sourceAccuracy('ting'));
  /** Smart LP checks on their own, to compare with the volume-based Ting alerts. */
  readonly smartAccuracy = computed(() => this.sourceAccuracy('smartlp'));

  /** The same as checkAccuracy, over checks started by one alert source (the check's saved plan says which). */
  sourceAccuracy(source: 'ting' | 'smartlp'): CallTally {
    const out = blank();
    for (const p of this.journal.checkRows()) {
      if (p.plan?.source !== source) continue;
      const m = this.feed.bestMark(p);
      if (m === '~' || !out[p.verdict]) continue;
      out[p.verdict].total++;
      if (m === '✓') out[p.verdict].right++;
    }
    return out;
  }

  // ---- How it learns

  readonly minExamples = MIN_EXAMPLES;
  /** The learned 4h model's five strongest signals. */
  readonly topWeights = computed(() => {
    const m = this.journal.state().model;
    return m ? weightRanking(m).slice(0, 5) : [];
  });
  /** Reset learning asks for a second click. */
  readonly confirmReset = signal(false);

  async resetLearning(): Promise<void> {
    if (!this.confirmReset()) {
      this.confirmReset.set(true);
      return;
    }
    this.confirmReset.set(false);
    await this.journal.resetLearning(Date.now());
  }

  exportJournal(): void {
    const url = URL.createObjectURL(new Blob([this.journal.exportJson()], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `lp-advisor-journal-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }
}
