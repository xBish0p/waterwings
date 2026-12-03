import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { HlmCardImports } from '@spartan-ng/helm/card';
import { CheckResult as Result } from '../pool-check.service';
import { ResultHeader } from './result-header';
import { ResultVerdict } from './result-verdict';
import { ResultStats } from './result-stats';
import { ResultLong } from './result-long';
import { ResultLps } from './result-lps';
import { ResultDetails } from './result-details';
import { ResultSignals } from './result-signals';

/**
 * A Pool check result: the live one under the form, or a saved copy in the check log (`savedAt`
 * set: dashed, "as saved", no live-only parts). Each visual section is its own component.
 */
@Component({
  selector: 'app-check-result',
  templateUrl: './check-result.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HlmCardImports, ResultHeader, ResultVerdict, ResultStats, ResultLong, ResultLps, ResultDetails, ResultSignals],
  host: { class: 'contents' },
})
export class CheckResult {
  readonly result = input.required<Result>();
  /** When a saved copy was made (the check log); unset for the live result. */
  readonly savedAt = input<number>();
}
