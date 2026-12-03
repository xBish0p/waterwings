import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { DecimalPipe, NgTemplateOutlet } from '@angular/common';
import { HlmButton } from '@spartan-ng/helm/button';
import { SettingsService } from '../settings.service';
import { CheckResult, PoolCheckService } from '../pool-check.service';
import { usdShort } from '../poolcheck';
import { hawkfiUrl, meteoraUrl } from '../links';
import { iconFailed, mins, sol } from '../format';

/**
 * The setup: shape, range, SL (pool price), TP, expected hold, the HawkFi line and the HawkFi /
 * Meteora buttons. Shown open when the 10-30 min call is Open, folded as "Setup if you open anyway"
 * otherwise.
 */
@Component({
  selector: 'app-result-stats',
  templateUrl: './result-stats.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DecimalPipe, NgTemplateOutlet, HlmButton],
  host: { class: 'contents' },
})
export class ResultStats {
  protected readonly settings = inject(SettingsService);
  readonly result = input.required<CheckResult>();
  /** The form's shape now ("yours"). */
  protected readonly checkShape = inject(PoolCheckService).formShape;
  /** The 10-30 min call (Quick), or an older result's single call. */
  protected readonly isOpen = computed(() => (this.result().calls?.quick.call ?? this.result().v.call) === 'Go');
  protected readonly hawkfiUrl = hawkfiUrl;
  protected readonly meteoraUrl = meteoraUrl;
  protected readonly iconFailed = iconFailed;
  protected readonly usdShort = usdShort;
  protected readonly sol = sol;
  protected readonly mins = mins;
}
