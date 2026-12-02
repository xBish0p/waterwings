import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmCardImports } from '@spartan-ng/helm/card';
import { HlmInput } from '@spartan-ng/helm/input';
import { SettingsService } from '../settings.service';
import { UiPrefsStore } from '../ui-prefs.store';
import { WalletsStore } from '../wallets.store';

/** Settings → Watched wallets (KOLs, market makers...): stored in this browser, shown by name only. */
@Component({
  selector: 'app-watched-wallets',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, HlmButton, HlmCardImports, HlmInput],
  host: { class: 'contents' },
  templateUrl: './watched-wallets.html',
})
export class WatchedWallets {
  protected readonly settings = inject(SettingsService);
  protected readonly wallets = inject(WalletsStore);
  protected readonly walletText = inject(UiPrefsStore).walletText;
  protected readonly watchAddOpen = this.wallets.watchAddOpen;
  protected readonly watchMessage = this.wallets.watchMessage;
  protected readonly addWatched = this.wallets.addWatched.bind(this.wallets);
  protected readonly removeWatched = this.wallets.removeWatched.bind(this.wallets);
}
