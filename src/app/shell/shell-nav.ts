import { Injectable, inject } from '@angular/core';
import { UiPrefsStore } from '../ui-prefs.store';
import { WalletsStore } from '../wallets.store';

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
    setTimeout(() => document.getElementById('changes-waiting')?.scrollIntoView({ block: 'start' }), 50);
  }

  /** Opens Settings at the Wallets section (optionally with the add form open). */
  manageWallets(add = false): void {
    this.uiPrefs.setTab('settings');
    if (add) this.wallets.openAdd();
    setTimeout(() => document.getElementById('wallets-settings')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  }
}
