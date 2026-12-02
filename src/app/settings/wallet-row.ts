import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HlmBadge } from '@spartan-ng/helm/badge';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmSpinnerImports } from '@spartan-ng/helm/spinner';
import { TrackedWallet } from '../models';
import { hawkfiFee, progressPct, sparkPoints, sparkZero } from '../personal';
import { PersonalService } from '../personal.service';
import { SettingsService } from '../settings.service';
import { UiPrefsStore } from '../ui-prefs.store';
import { WalletsStore } from '../wallets.store';
import { WalletDetails } from './wallet-details';

/**
 * One tracked wallet in Settings → Wallets: name or label edit, HawkFi badge, net / fees / HawkFi fee,
 * sparkline, the history-read bar, and its details when opened. The host is the list item itself.
 */
@Component({
  // The host is the list item, so the list stays a plain ul > li.
  selector: 'li[app-wallet-row]',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DecimalPipe, FormsModule, HlmBadge, HlmButton, HlmInput, HlmSpinnerImports, WalletDetails],
  templateUrl: './wallet-row.html',
})
export class WalletRow {
  readonly wallet = input.required<TrackedWallet>();

  protected readonly settings = inject(SettingsService);
  protected readonly personal = inject(PersonalService);
  private readonly wallets = inject(WalletsStore);
  private readonly uiPrefs = inject(UiPrefsStore);
  protected readonly walletText = this.uiPrefs.walletText;

  /** This wallet's history read (personal.service.ts). */
  protected readonly history = computed(() => this.personal.state().get(this.wallet().address));
  /** Estimated HawkFi fee (0 for direct wallets). */
  protected readonly hawkfiFee = computed(() => hawkfiFee(this.history()?.summary?.feesSol ?? 0, this.wallet().hawkfi, this.settings.thresholds().hawkfiFeePct));
  protected readonly isOpen = computed(() => this.wallets.walletOpen().has(this.wallet().address));

  protected readonly editingLabel = this.wallets.editingLabel;
  protected readonly draftLabel = this.wallets.draftLabel;
  protected readonly draftHawkfi = this.wallets.draftHawkfi;
  protected readonly draftLearn = this.wallets.draftLearn;
  protected readonly copied = this.wallets.copied;
  protected readonly walletCounts = this.wallets.walletCounts;
  protected readonly duplicates = this.wallets.duplicates;
  protected readonly toggleWallet = this.wallets.toggleWallet.bind(this.wallets);
  protected readonly startLabel = this.wallets.startLabel.bind(this.wallets);
  protected readonly cancelLabel = this.wallets.cancelLabel.bind(this.wallets);
  protected readonly saveEdit = this.wallets.saveEdit.bind(this.wallets);
  protected readonly copyAddress = this.wallets.copyAddress.bind(this.wallets);
  protected readonly walletError = this.wallets.walletError.bind(this.wallets);
  protected readonly progressPct = progressPct;
  protected readonly sparkPoints = sparkPoints;
  protected readonly sparkZero = sparkZero;

  protected walletTip(w: TrackedWallet): string {
    return this.wallets.walletTip(w, this.uiPrefs.privacy(), this.walletText);
  }
}
