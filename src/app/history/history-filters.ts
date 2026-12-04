import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmInputImports } from '@spartan-ng/helm/input';
import { HISTORY_RANGES, HISTORY_SOURCES, HistoryFilter, HistoryStore } from '../history.store';
import { EntryCall } from '../poolcheck';

/** History filters: date range, sources, call, outcome and a token search. */
@Component({
  selector: 'app-history-filters',
  templateUrl: './history-filters.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HlmButtonImports, HlmInputImports],
  host: { class: 'contents' },
})
export class HistoryFilters {
  protected readonly store = inject(HistoryStore);
  protected readonly ranges = HISTORY_RANGES;
  protected readonly sources = HISTORY_SOURCES;
  protected readonly calls: { id: EntryCall | undefined; label: string }[] = [
    { id: undefined, label: 'Any call' },
    { id: 'Go', label: 'Open' },
    { id: 'Caution', label: 'Wait' },
    { id: 'Skip', label: "Don't open" },
  ];
  protected readonly outcomes: { id: HistoryFilter['outcome']; label: string; title: string }[] = [
    { id: undefined, label: 'Any result', title: 'Every row' },
    { id: 'right', label: '✓ right', title: 'Checks whose Hold call was right at 4 h (net, fees in)' },
    { id: 'wrong', label: '✗ wrong', title: 'Checks whose Hold call was wrong at 4 h (net, fees in)' },
    { id: 'pending', label: '~ pending', title: 'Checks not scored at 4 h yet' },
  ];
  /** The token search waits for a pause in typing. */
  private searchTimer?: ReturnType<typeof setTimeout>;
  protected search(e: Event): void {
    const q = (e.target as HTMLInputElement).value;
    clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => this.store.setFilter({ q }), 250);
  }
}
