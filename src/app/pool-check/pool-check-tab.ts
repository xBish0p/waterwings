import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { HlmCardImports } from '@spartan-ng/helm/card';
import { HlmSkeletonImports } from '@spartan-ng/helm/skeleton';
import { PoolCheckService } from '../pool-check.service';
import { CheckForm } from './check-form';
import { CheckResult } from './check-result';
import { CheckLog } from './check-log';

/**
 * The Pool check tab: the form, the live result (loaded when it first comes into view) and the check
 * log of the shown token.
 */
@Component({
  selector: 'app-pool-check-tab',
  templateUrl: './pool-check-tab.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HlmCardImports, HlmSkeletonImports, CheckForm, CheckResult, CheckLog],
  // Its sections are the tab panel's own children (the panel spaces them).
  host: { class: 'contents' },
})
export class PoolCheckTab {
  /** The element App briefly highlights after opening or re-running a check ('check-panel', 'log-<id>'). */
  readonly revealed = input('');
  protected readonly checkResult = inject(PoolCheckService).checkResult;
}
