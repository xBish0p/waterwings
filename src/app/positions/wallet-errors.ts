import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { WalletsStore } from '../wallets.store';
import { UiPrefsStore } from '../ui-prefs.store';

/** Wallets that couldn't be read this refresh, one line each (masked in privacy mode). */
@Component({
  selector: 'app-wallet-errors',
  templateUrl: './wallet-errors.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'contents' },
})
export class WalletErrors {
  protected readonly walletErrors = inject(WalletsStore).walletErrors;
  protected readonly walletText = inject(UiPrefsStore).walletText;
}
