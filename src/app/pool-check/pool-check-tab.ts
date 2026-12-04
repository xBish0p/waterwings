import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { PoolCheckService } from '../pool-check.service';
import { CheckActions } from '../check-actions.service';
import { CheckForm } from './check-form';
import { CheckResult } from './check-result';
import { CheckLog } from './check-log';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HistoryStore } from '../history.store';
import { HistoryView } from '../history/history-view';

/**
 * The Pool check tab: the form, the live result (loaded when it first comes into view) and the check
 * log of the shown token; or, switched at the top, the History of alerts and checks.
 */
@Component({
  selector: 'app-pool-check-tab',
  templateUrl: './pool-check-tab.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CheckForm, CheckResult, CheckLog, HlmButtonImports, HistoryView],
  // Its sections are the tab panel's own children (the panel spaces them).
  host: { class: 'contents' },
})
export class PoolCheckTab {
  /** The element briefly highlighted after opening or re-running a check ('check-panel', 'log-<id>'). */
  protected readonly revealed = inject(CheckActions).revealed;
  protected readonly checkResult = inject(PoolCheckService).checkResult;
  protected readonly history = inject(HistoryStore);
}
