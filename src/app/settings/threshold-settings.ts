import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { HlmCardImports } from '@spartan-ng/helm/card';
import { HlmInput } from '@spartan-ng/helm/input';
import { Thresholds } from '../models';
import { PositionsRefreshService } from '../positions-refresh.service';
import { SettingsService } from '../settings.service';
import { THRESHOLD_GROUPS } from './threshold-groups';
import { withThreshold } from './settings-edit';

/** Settings → the threshold boxes (Alerts and refresh, Entry, Exit, Close rules, Advanced). */
@Component({
  selector: 'app-threshold-groups',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, HlmCardImports, HlmInput],
  host: { class: 'contents' },
  templateUrl: './threshold-settings.html',
})
export class ThresholdGroups {
  protected readonly settings = inject(SettingsService);
  private readonly refresh = inject(PositionsRefreshService);
  protected readonly thresholdGroups = THRESHOLD_GROUPS;

  protected setThreshold(key: keyof Thresholds, value: number): void {
    this.settings.thresholds.update((t) => withThreshold(t, key, value));
    this.refresh.reassess();
  }
}
