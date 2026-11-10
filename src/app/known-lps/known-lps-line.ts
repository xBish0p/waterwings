import { ChangeDetectionStrategy, Component, computed, effect, inject, input, untracked } from '@angular/core';
import { lpLine } from './known-lps';
import { KnownLpsService, SCORES_PER_CHECK } from './known-lps.service';

/**
 * The Pool check's "LPs here" line: other wallets with an open position in the pool, how many are known
 * winners (on your list, or a winning 30-day record) and how many are bots. Display only.
 */
@Component({
  selector: 'app-known-lps-line',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex w-full items-center gap-1.5 text-xs' },
  template: `
    @if (summary(); as s) {
      <span [class.text-hold]="s.known > 0" [class.text-muted-foreground]="!s.known" [title]="title()">{{ text() }}</span>
    } @else {
      <span class="text-muted-foreground">Reading this pool's LPs…</span>
    }
  `,
})
export class KnownLpsLine {
  private readonly lps = inject(KnownLpsService);
  readonly pool = input.required<string>();
  protected readonly summary = computed(() => this.lps.byPool().get(this.pool()));
  protected readonly text = computed(() => {
    const s = this.summary();
    return s ? lpLine(s) : '';
  });
  protected readonly title = computed(
    () =>
      `Wallets with an open position in this pool (yours left out), from the chain. Known winner: on your list (Settings → Known LPs) or, on Meteora over the last 30 days, 5+ pools and up 4+ SOL net (fees in), about the top 18% of scored LPs. Automated: positions owned by a vault or program (HawkFi and the like); they count as winners like anyone else. Scalper: 20+ pools a day, shown apart and not counted as a known winner. Up to ${SCORES_PER_CHECK} new wallets are scored per check and kept 3 days. Shown only; it doesn't change the call.`,
  );

  constructor() {
    effect(() => {
      const pool = this.pool();
      untracked(() => void this.lps.check(pool));
    });
  }
}
