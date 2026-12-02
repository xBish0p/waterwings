import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { CheckResult } from '../pool-check.service';
import { KnownLpsService } from '../known-lps/known-lps.service';
import { KnownLpsLine } from '../known-lps/known-lps-line';
import { lpLine } from '../known-lps/known-lps';
import { smartLine } from '../smart-lp';
import { ResultSmart } from './result-smart';

/** Other LPs: the Known LPs line (live only) and the Smart LP wallets, shown only. The host is the details element itself. */
@Component({
  selector: 'details[app-result-lps]',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [KnownLpsLine, ResultSmart],
  template: `
    @let cr = result();
    <summary class="flex cursor-pointer select-none justify-between gap-2 font-medium"><span>Other LPs</span><span class="min-w-0 truncate font-normal text-muted-foreground">{{ line() }}</span></summary>
    <div class="mt-2 flex flex-col gap-2">
      @if (!savedAt()) { <app-known-lps-line [pool]="cr.a.holding.poolAddress" /> }
      <app-result-smart [result]="cr" />
      <p class="text-xs text-muted-foreground">Shown only: not part of the call or the bar until it has been backtested.</p>
    </div>
  `,
})
export class ResultLps {
  private readonly lps = inject(KnownLpsService);
  readonly result = input.required<CheckResult>();
  readonly savedAt = input<number>();
  /** The folded line: the Known LPs summary, else the Smart LP one. */
  protected readonly line = computed(() => {
    const s = this.savedAt() ? undefined : this.lps.byPool().get(this.result().a.holding.poolAddress);
    const sm = this.result().smart;
    return s ? lpLine(s) : sm ? smartLine(sm) : '';
  });
}
