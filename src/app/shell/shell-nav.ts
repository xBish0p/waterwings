import { Injectable, inject } from '@angular/core';
import { UiPrefsStore } from '../ui-prefs.store';
import { WalletsStore } from '../wallets.store';
import { whenEl } from '../when-el';

/**
 * Jumps into Settings from the header and the Positions tab (the same steps as App's `openChanges`
 * and `manageWallets`; App's `setTab` only adds work for Track record, so Settings goes straight to the store).
 */
@Injectable({ providedIn: 'root' })
export class ShellNav {
  private readonly uiPrefs = inject(UiPrefsStore);
  private readonly wallets = inject(WalletsStore);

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
