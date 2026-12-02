import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { HlmTableImports } from '@spartan-ng/helm/table';
import { CheckResult, PoolCheckService } from '../pool-check.service';
import { PersonalService } from '../personal.service';
import { SidedPlan, bestWidth } from '../sided';
import { tpAdvice } from '../personal';
import { mins, sol } from './check-format';

/**
 * Range and HawkFi plan: the best width against yours over Hold and Quick, the plan to enter in
 * HawkFi (size, bins, shape, SL, TP), the noise warning and how it's worked out. The host is the
 * details element itself.
 */
@Component({
  selector: 'details[app-result-range]',
  templateUrl: './result-range.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DecimalPipe, HlmTableImports],
})
export class ResultRange {
  private readonly personalRuns = inject(PersonalService);
  readonly result = input.required<CheckResult>();
  readonly sided = input.required<SidedPlan>();
  /** The form's shape now. */
  protected readonly checkShape = inject(PoolCheckService).formShape;
  /** Walk-away TP from the open, from your HawkFi runs (App's openTp). */
  protected readonly openTp = computed(() => tpAdvice(this.personalRuns.allRuns(), 0));
  protected readonly bestWidth = bestWidth;
  protected readonly sol = sol;
  protected readonly mins = mins;
}
