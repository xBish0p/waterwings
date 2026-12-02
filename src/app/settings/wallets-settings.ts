import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmCardImports } from '@spartan-ng/helm/card';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmLabel } from '@spartan-ng/helm/label';
import { PositionsRefreshService } from '../positions-refresh.service';
import { SettingsService } from '../settings.service';
import { UiPrefsStore } from '../ui-prefs.store';
import { WalletsStore } from '../wallets.store';
import { StopTest } from './stop-test';
import { WalletRow } from './wallet-row';

/**
 * Settings → Wallets: add (paste) wallets, undo a removal, expand or collapse every row, the wallet
 * rows themselves and the stop tested on your history. State lives in WalletsStore; the paste form's
 * fields are plain fields on the store, bound here with ngModel.
 */
@Component({
  selector: 'app-wallets-settings',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, HlmButton, HlmCardImports, HlmInput, HlmLabel, WalletRow, StopTest],
  host: { class: 'contents' },
  templateUrl: './wallets-settings.html',
})
export class WalletsSettings {
  protected readonly settings = inject(SettingsService);
  protected readonly wallets = inject(WalletsStore);
  private readonly refresh = inject(PositionsRefreshService);
  protected readonly walletText = inject(UiPrefsStore).walletText;
  protected readonly addOpen = this.wallets.addOpen;
  protected readonly pasteMessage = this.wallets.pasteMessage;
  protected readonly undo = this.wallets.undo;
  protected readonly allWalletsOpen = this.wallets.allWalletsOpen;
  protected readonly openAdd = this.wallets.openAdd.bind(this.wallets);
  protected readonly closeAdd = this.wallets.closeAdd.bind(this.wallets);
  protected readonly addPasted = this.wallets.addPasted.bind(this.wallets);
  protected readonly setWalletsOpen = this.wallets.setWalletsOpen.bind(this.wallets);

  /** Undo puts the wallet back and refreshes the positions (as App's undoRemove did). */
  protected undoRemove(): void {
    if (this.wallets.undoRemove()) void this.refresh.analyze();
  }
}
