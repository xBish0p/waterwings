import { ChangeDetectionStrategy, Component, DestroyRef, inject } from '@angular/core';
import { HlmCardImports } from '@spartan-ng/helm/card';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmSpinnerImports } from '@spartan-ng/helm/spinner';
import { HistoryStore } from '../history.store';
import { HistoryFilters } from './history-filters';
import { HistorySummaryLine } from './history-summary';
import { HistoryRowItem } from './history-row';

/** Pool check → History: filters, the summary for them, and the list (one page, then "Load more"). */
@Component({
  selector: 'app-history-view',
  templateUrl: './history-view.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HlmCardImports, HlmButtonImports, HlmSpinnerImports, HistoryFilters, HistorySummaryLine, HistoryRowItem],
  host: { class: 'contents' },
})
export class HistoryView {
  protected readonly store = inject(HistoryStore);

  constructor() {
    // New alerts, checks and marks keep coming: the first page is read again each minute while shown.
    const timer = setInterval(() => this.store.refresh(), 60_000);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }
}
