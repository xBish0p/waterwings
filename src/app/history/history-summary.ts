import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { HistorySummary } from '../history.store';

/** The summary for the current filters: counts, and how the Open calls did (sample sizes shown). */
@Component({
  selector: 'app-history-summary',
  templateUrl: './history-summary.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'contents' },
})
export class HistorySummaryLine {
  readonly s = input.required<HistorySummary>();
  protected pct(n: number, d: number): string {
    return d ? `${Math.round((n / d) * 100)}%` : '–';
  }
  protected signed(x: number): string {
    return `${x > 0 ? '+' : x < 0 ? '−' : ''}${Math.abs(x).toFixed(1)}%`;
  }
}
