import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { HlmBadge } from '@spartan-ng/helm/badge';
import { HlmCardImports } from '@spartan-ng/helm/card';
import { CheckResult as Result } from '../pool-check.service';
import { mins, sol } from './check-format';
import { ResultHeader } from './result-header';
import { ResultSmart } from './result-smart';
import { ResultCalls } from './result-calls';
import { ResultStats } from './result-stats';
import { ResultSignals } from './result-signals';
import { ResultShapes } from './result-shapes';
import { ResultRange } from './result-range';
import { ResultRisk } from './result-risk';

/**
 * A Pool check result: the live one under the form, or a saved copy in the check log (`savedAt`
 * set: dashed, "as saved", no live-only parts). Each visual section is its own component.
 */
@Component({
  selector: 'app-check-result',
  templateUrl: './check-result.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DecimalPipe, HlmBadge, HlmCardImports, ResultHeader, ResultSmart, ResultCalls, ResultStats, ResultSignals, ResultShapes, ResultRange, ResultRisk],
  host: { class: 'contents' },
})
export class CheckResult {
  readonly result = input.required<Result>();
  /** When a saved copy was made (the check log); unset for the live result. */
  readonly savedAt = input<number>();
  protected readonly sol = sol;
  protected readonly mins = mins;
}
