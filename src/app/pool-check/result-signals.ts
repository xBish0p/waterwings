import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { HlmBadge } from '@spartan-ng/helm/badge';
import { HlmSpinnerImports } from '@spartan-ng/helm/spinner';
import { PositionsStore } from '../positions.store';
import { ChecksFeedStore } from '../checks-feed.store';
import { RhythmService } from '../rhythm.service';
import { CheckResult } from '../pool-check.service';
import { momentum } from '../advisor';
import { usdShort } from '../poolcheck';
import { RugRisk, feeTier } from '../rug-risk';
import { GROUP_LABEL } from '../exitwatch';
import { busyHourAhead } from '../rhythm';

/**
 * Signals: token and pool volume, volume vs the hour's normal, your own record here, accumulation,
 * borrowed history, holders loading, the gamble fee tier, linked holders, clusters, group exits,
 * watched wallets and the market's busy hour ahead: the always-visible strip at the foot of the card.
 */
@Component({
  selector: 'app-result-signals',
  templateUrl: './result-signals.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DecimalPipe, HlmBadge, HlmSpinnerImports],
  host: { class: 'contents' },
})
export class ResultSignals {
  private readonly positions = inject(PositionsStore);
  private readonly feed = inject(ChecksFeedStore);
  private readonly rhythm = inject(RhythmService);
  readonly result = input.required<CheckResult>();
  /** When a saved copy was made (the check log); unset for the live result. */
  readonly savedAt = input<number>();

  protected readonly momentumView = computed(() => momentum(this.result().a.pool, this.result().a.pace));
  /** Your own record in this pool or token (positions.store.ts). */
  protected readonly personal = computed(() => this.positions.personalCheck(this.result().a, this.savedAt()));
  /** A busy market hour coming up (App's header market clock, its busyAhead part). */
  protected readonly busyAhead = computed(() => {
    const r = this.rhythm.rhythm();
    return r ? busyHourAhead(r, this.positions.clock()) : undefined;
  });
  protected readonly usdShort = usdShort;
  protected readonly feeTier = feeTier;
  protected readonly groupLabel = GROUP_LABEL;
  protected gamble(rug: RugRisk, createdAt: number | undefined): boolean {
    return this.positions.gamble(rug, createdAt);
  }
  protected groupWord(level: string): string {
    return this.feed.groupWord(level);
  }
}
