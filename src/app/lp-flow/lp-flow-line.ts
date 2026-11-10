import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { LP_FLOW } from './lp-flow';
import { LpFlowService } from './lp-flow.service';

/** The card's LP flow line: other LPs entering or leaving the pool. Display only. */
@Component({
  selector: 'app-lp-flow-line',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex h-5 min-w-0 items-center text-xs' },
  template: `
    @if (view(); as v) {
      <span
        class="min-w-0 truncate"
        [class.text-hold]="v.level === 'entering'"
        [class.text-watch]="v.level === 'leaving'"
        [class.text-close]="v.level === 'leaving-fast'"
        [class.text-muted-foreground]="!v.level || v.level === 'steady'"
        [title]="title"
        >{{ v.text }}</span
      >
    } @else if (!flow.serverOk()) {
      <span class="text-muted-foreground" title="LP flow is read by the local journal server. Restart npm start so the new version runs.">LP flow: restart npm start to turn on</span>
    } @else {
      <span class="text-muted-foreground" [title]="title">LP flow: reading…</span>
    }
  `,
})
export class LpFlowLine {
  protected readonly flow = inject(LpFlowService);
  readonly pool = input.required<string>();
  protected readonly view = computed(() => this.flow.byPool().get(this.pool()));
  protected readonly title =
    `Other LPs in this pool over the last ${LP_FLOW.longMin} minutes (${LP_FLOW.shortMin} for a fast exit), read every minute from the chain by the local server; your own positions left out. ` +
    `+opened / −closed: positions opened and closed, not counting rebalances (a close and reopen by the same wallet within ${LP_FLOW.rebalanceMin} minutes) or scalpers. Liquidity: their liquidity valued at each bin's own price, so a price move doesn't change it; only adds and removes do. ` +
    `Entering: liquidity up ${LP_FLOW.trendPct}%+, or up ${LP_FLOW.leanPct}%+ with ${LP_FLOW.leanCount}+ more LPs. Leaving: the same downward. Fast (red): down ${LP_FLOW.fastLongPct}%+ in ${LP_FLOW.longMin}m or ${LP_FLOW.fastShortPct}%+ in ${LP_FLOW.shortMin}m. ` +
    `Known: on your list or a winning record. Scalpers (20+ pools a day) shown apart; automated LPs (HawkFi and the like) count like anyone else. Thresholds picked before any data; shown only, no effect on the call.`;
}
