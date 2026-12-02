import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { JournalService } from '../journal.service';
import { CheckResult } from '../pool-check.service';
import { usdShort } from '../poolcheck';
import { mins, sol } from '../format';
import { ResultShapes } from './result-shapes';
import { ResultRange } from './result-range';
import { ResultRisk } from './result-risk';

/**
 * Pool details: price vs the market, the SOL side, fee, TVL and volume, the score line, then the
 * range plan, shape comparison and token risk as expanders of their own. The host is the details
 * element itself.
 */
@Component({
  selector: 'details[app-result-details]',
  templateUrl: './result-details.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DecimalPipe, ResultShapes, ResultRange, ResultRisk],
})
export class ResultDetails {
  protected readonly journal = inject(JournalService);
  readonly result = input.required<CheckResult>();
  protected readonly usdShort = usdShort;
  protected readonly sol = sol;
  protected readonly mins = mins;
}
