import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { ChangesPanel } from '../changes/changes-panel';
import { ChangesService } from '../changes/changes.service';
import { KnownLpsSettings } from '../known-lps/known-lps-settings';
import { UiPrefsStore } from '../ui-prefs.store';
import { AlertSounds } from './alert-sounds';
import { ApiUsage } from './api-usage';
import { AppearanceSettings } from './appearance-settings';
import { DataKeys } from './data-keys';
import { ThresholdGroups } from './threshold-settings';
import { WalletsSettings } from './wallets-settings';
import { WatchedWallets } from './watched-wallets';

/** The Settings tab: changes waiting, appearance, sounds, wallets, known LPs, watched wallets, keys, API usage and thresholds. */
@Component({
  selector: 'app-settings-tab',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ChangesPanel, AppearanceSettings, AlertSounds, WalletsSettings, KnownLpsSettings, WatchedWallets, DataKeys, ApiUsage, ThresholdGroups],
  host: { class: 'contents' },
  templateUrl: './settings-tab.html',
})
export class SettingsTab {
  protected readonly changes = inject(ChangesService);
  protected readonly walletText = inject(UiPrefsStore).walletText;
}
