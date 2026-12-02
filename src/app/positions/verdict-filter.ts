import { ChangeDetectionStrategy, Component, computed, inject, model, output } from '@angular/core';
import { HlmButton } from '@spartan-ng/helm/button';
import { Verdict } from '../models';
import { usd } from '../advisor';
import { holdingId } from '../cards';
import { PositionsStore } from '../positions.store';
import { PositionsRefreshService } from '../positions-refresh.service';

/** The All / Close / Watch / Hold filter with counts, the total in open positions, and Expand / Collapse all. */
@Component({
  selector: 'app-verdict-filter',
  templateUrl: './verdict-filter.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HlmButton],
  host: { class: 'contents' },
})
export class VerdictFilter {
  private readonly expanded = inject(PositionsStore).expanded;
  protected readonly assessments = inject(PositionsRefreshService).assessments;

  readonly filter = model<Verdict | 'All'>('All');
  /** Expand all (true) or Collapse all (false). */
  readonly cardsOpen = output<boolean>();

  protected readonly usd = usd;
  protected readonly counts = computed(() => {
    const c = { Close: 0, Watch: 0, Hold: 0 };
    for (const a of this.assessments()) c[a.verdict]++;
    return c;
  });
  protected readonly totalValue = computed(() => this.assessments().reduce((s, a) => s + a.holding.balancesUsd, 0));
  protected readonly allCardsOpen = computed(() => {
    const open = this.expanded();
    const rows = this.assessments().map((a) => holdingId(a.holding));
    return rows.length > 0 && rows.every((id) => open.has(id));
  });
  protected setCardsOpen(open: boolean): void {
    this.cardsOpen.emit(open);
  }
}
