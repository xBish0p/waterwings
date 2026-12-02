import { ChangeDetectionStrategy, Component, DestroyRef, inject } from '@angular/core';
import { HlmTabsImports } from '@spartan-ng/helm/tabs';
import { UiPrefsStore } from './ui-prefs.store';
import { AppStartup } from './shell/app-startup';
import { ShellNav } from './shell/shell-nav';
import { AppHeader } from './shell/app-header';
import { HealthStrip } from './shell/health-strip';
import { QuickCheck } from './quick-check/quick-check';
import { PoolsSidebar } from './pools-sidebar/pools-sidebar';
import { PositionsTab } from './positions/positions-tab';
import { PoolCheckTab } from './pool-check/pool-check-tab';
import { RecordTab } from './record/record-tab';
import { SettingsTab } from './settings/settings-tab';
import { ChangesPanel } from './changes/changes-panel';

/**
 * The shell: the header, the health strip, the Pools column and one component per tab. State lives in
 * the stores and services; App only starts them (AppStartup) and holds the tab bar.
 */
@Component({
  selector: 'app-root',
  imports: [HlmTabsImports, AppHeader, HealthStrip, QuickCheck, PoolsSidebar, PositionsTab, PoolCheckTab, RecordTab, SettingsTab, ChangesPanel],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './app.html',
})
export class App {
  /** Created first, so the services start in the order they always have (shell/app-startup.ts). */
  private readonly startup = inject(AppStartup);
  private readonly uiPrefs = inject(UiPrefsStore);
  private readonly nav = inject(ShellNav);

  protected readonly tab = this.uiPrefs.tab;
  /** The Pools column folded into a rail (from 900px wide; below that it sits above the positions). */
  protected readonly railFolded = this.uiPrefs.railFolded;

  constructor() {
    this.startup.start(inject(DestroyRef));
  }

  protected setTab(t: string): void {
    this.nav.setTab(t);
  }
}
