import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { SettingsService } from '../settings.service';
import { CheckResult, PoolCheckService } from '../pool-check.service';
import { usdShort } from '../poolcheck';
import { mins, sol } from './check-format';

/** The result's figures row: TP, SL (pool price), expected hold and best shape. */
@Component({
  selector: 'app-result-stats',
  templateUrl: './result-stats.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DecimalPipe],
  host: { class: 'contents' },
})
export class ResultStats {
  protected readonly settings = inject(SettingsService);
  readonly result = input.required<CheckResult>();
  /** The form's shape now ("yours"). */
  protected readonly checkShape = inject(PoolCheckService).formShape;
  protected readonly usdShort = usdShort;
  protected readonly sol = sol;
  protected readonly mins = mins;
}
