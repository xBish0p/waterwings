import { Injectable, inject } from '@angular/core';
import { UiPrefsStore } from '../ui-prefs.store';
import { WalletsStore } from '../wallets.store';
import { ChecksFeedStore } from '../checks-feed.store';
import { whenEl } from '../when-el';

/**
 * The tab bar's tab switch (Track record re-scores past checks when it opens), and the jumps into
 * Settings from the header and the Positions tab (straight to the store: only Track record adds work).
 */
@Injectable({ providedIn: 'root' })
export class ShellNav {
  private readonly uiPrefs = inject(UiPrefsStore);
  private readonly wallets = inject(WalletsStore);
  private readonly feed = inject(ChecksFeedStore);

  /** A tab picked in the tab bar. */
  setTab(t: string): void {
    this.uiPrefs.setTab(t);
    // Opening Track record re-scores past checks now (otherwise every 10 minutes).
    if (t === 'record') void this.feed.refreshReplays(true);
  }

  /** The header's "N waiting": Settings, scrolled to Changes waiting. */
  openChanges(): void {
    this.uiPrefs.setTab('settings');
    // Settings loads when first opened, so wait for the section if it isn't there yet.
    setTimeout(() => whenEl('changes-waiting', (el) => el.scrollIntoView({ block: 'start' })), 50);
  }

  /** Opens Settings at the Wallets section (optionally with the add form open). */
  manageWallets(add = false): void {
    this.uiPrefs.setTab('settings');
    if (add) this.wallets.openAdd();
    setTimeout(() => whenEl('wallets-settings', (el) => el.scrollIntoView({ behavior: 'smooth', block: 'start' })));
  }
}
