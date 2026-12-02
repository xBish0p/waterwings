import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { PositionsStore } from '../positions.store';
import { UsageStore } from '../usage.store';
import { CheckResult } from '../pool-check.service';
import { short, usd } from '../advisor';

/** Token risk and pool: the pool's TVL, volume and fee, and each token's risk figures and sources. The host is the details element itself. */
@Component({
  selector: 'details[app-result-risk]',
  templateUrl: './result-risk.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DecimalPipe],
})
export class ResultRisk {
  readonly result = input.required<CheckResult>();
  protected readonly clock = inject(PositionsStore).clock;
  protected readonly stAsOf = inject(UsageStore).stAsOf;
  protected readonly usd = usd;
  protected readonly short = short;
}
