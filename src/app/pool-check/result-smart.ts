import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { HlmTableImports } from '@spartan-ng/helm/table';
import { CheckResult } from '../pool-check.service';
import { holdText, smartLine, usdText } from '../smart-lp';

/** Smart LP: the proven wallets in this pool at the alert, their records and ranges (shown and logged only). */
@Component({
  selector: 'app-result-smart',
  templateUrl: './result-smart.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HlmTableImports],
  host: { class: 'contents' },
})
export class ResultSmart {
  readonly result = input.required<CheckResult>();
  protected readonly smartLine = smartLine;
  protected readonly usdText = usdText;
  protected readonly holdText = holdText;
}
