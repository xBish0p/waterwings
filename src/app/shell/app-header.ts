import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, output, signal } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { HlmTabsImports } from '@spartan-ng/helm/tabs';
import { HlmButton } from '@spartan-ng/helm/button';
import { SettingsService } from '../settings.service';
import { RhythmService } from '../rhythm.service';
import { ChangesService } from '../changes/changes.service';
import { UsageStore } from '../usage.store';
import { AlertsStore } from '../alerts.store';
import { UiPrefsStore } from '../ui-prefs.store';
import { PositionsStore } from '../positions.store';
import { PositionsRefreshService } from '../positions-refresh.service';
import { ChecksFeedStore } from '../checks-feed.store';
import { ShellNav } from './shell-nav';
import { marketClock } from './market-clock';

/**
 * The page header: the tab bar, the pool search button, the market clock, the changes-waiting count,
 * the rate-limit dot, alerts, privacy and Check now. The tab bar sits inside App's `hlm-tabs`, so its
 * triggers find the tabs through the element tree as before.
 */
@Component({
  selector: 'app-header',
  templateUrl: './app-header.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DecimalPipe, HlmTabsImports, HlmButton],
  // The <header> stays a direct child of the tabs' column.
  host: { class: 'contents' },
})
export class AppHeader {
  protected readonly settings = inject(SettingsService);
  protected readonly rhythm = inject(RhythmService);
  protected readonly changes = inject(ChangesService);
  private readonly usageStore = inject(UsageStore);
  private readonly alertsStore = inject(AlertsStore);
  private readonly uiPrefs = inject(UiPrefsStore);
  private readonly positions = inject(PositionsStore);
  private readonly refresh = inject(PositionsRefreshService);
  private readonly nav = inject(ShellNav);

  /** "Check pool": App opens the search box (QuickCheck). */
  readonly openSearch = output<void>();

  protected readonly marketClock = computed(() => marketClock(this.positions.clock(), this.rhythm.rhythm()));
  protected limitNote(): string | undefined {
    this.gateTick();
    return this.usageStore.limitNote();
  }
  protected readonly privacy = this.uiPrefs.privacy;
  protected readonly togglePrivacy = this.uiPrefs.togglePrivacy.bind(this.uiPrefs);
  protected readonly loading = this.refresh.loading;
  protected readonly lastRun = this.refresh.lastRun;
  protected readonly analyze = this.refresh.analyze.bind(this.refresh);
  protected readonly clockTime = inject(ChecksFeedStore).clockTime;
  protected openChanges(): void {
    this.nav.openChanges();
  }

  /** Notification permission isn't a signal: a change to it redraws the header straight away. */
  private readonly permission = signal(0);
  /** Rate-limit pauses aren't signals either: look again every 5 s (App used to on its frequent redraws). */
  private readonly gateTick = signal(0);
  constructor() {
    const destroyRef = inject(DestroyRef);
    let status: PermissionStatus | undefined;
    navigator.permissions
      ?.query({ name: 'notifications' })
      .then((s) => {
        status = s;
        s.onchange = () => this.permission.update((n) => n + 1);
      })
      .catch(() => undefined);
    const t = setInterval(() => this.gateTick.update((n) => n + 1), 5_000);
    destroyRef.onDestroy(() => {
      clearInterval(t);
      if (status) status.onchange = null;
    });
  }
  protected alertsOn(): boolean {
    this.permission();
    return this.alertsStore.alertsOn();
  }
  protected readonly enableAlerts = this.alertsStore.enableAlerts.bind(this.alertsStore);
}
