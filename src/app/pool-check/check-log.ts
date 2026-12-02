import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { HlmCardImports } from '@spartan-ng/helm/card';
import { HlmSkeletonImports } from '@spartan-ng/helm/skeleton';
import { ChecksFeedStore } from '../checks-feed.store';
import { PositionsStore } from '../positions.store';
import { CheckResult as Result } from '../pool-check.service';
import { savedResult } from '../check-log';
import { CALL_LABEL, usdShort } from '../poolcheck';
import { tingLine } from '../ting-fields';
import { CheckResult } from './check-result';
import { mins, when } from '../format';

/**
 * The check log under the Pool check: every check of the shown token or pool, newest first, with
 * its marks. A row opens to its saved result (loaded when it comes into view) or, for an older check,
 * what was kept.
 */
@Component({
  selector: 'app-check-log',
  templateUrl: './check-log.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DecimalPipe, HlmCardImports, HlmSkeletonImports, CheckResult],
  host: { class: 'contents' },
})
export class CheckLog {
  private readonly feed = inject(ChecksFeedStore);
  private readonly positions = inject(PositionsStore);
  /** The element briefly highlighted ('log-<id>' after opening a check from the Pools column; CheckActions). */
  readonly revealed = input('');

  protected readonly logFor = this.feed.logFor;
  protected readonly logOpen = this.feed.logOpen;
  protected readonly checkLogRows = this.feed.checkLogRows;
  /** Each row with its saved result, marks and Ting figures, worked out once per change of the log. */
  protected readonly rows = computed(() =>
    this.checkLogRows().map((p) => ({ p, saved: savedResult(p) as Result | undefined, marks: this.feed.logMarks(p), ting: this.feed.rowTing(p) })),
  );
  protected readonly callLabel = CALL_LABEL;
  protected readonly tingLine = tingLine;
  protected readonly usdShort = usdShort;
  protected readonly when = when;
  protected readonly mins = mins;

  protected toggleLogRow(id: string): void {
    this.feed.toggleLogRow(id);
  }
  protected logOutcomes(id: string) {
    return this.feed.logOutcomes(id);
  }
  protected age(ms: number | undefined): string {
    return this.positions.age(ms);
  }
}
