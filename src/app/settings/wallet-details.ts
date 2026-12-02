import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { HlmButton } from '@spartan-ng/helm/button';
import { usd } from '../advisor';
import { TrackedWallet } from '../models';
import { progressPct } from '../personal';
import { PersonalService, WalletHistory } from '../personal.service';
import { SettingsService } from '../settings.service';
import { WalletsStore } from '../wallets.store';
import { dayText } from './settings-edit';

/** An opened wallet row: result, DAMM v2 totals, fees by month and week, history read, and Remove. */
@Component({
  selector: 'app-wallet-details',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DecimalPipe, HlmButton],
  host: { class: 'contents' },
  templateUrl: './wallet-details.html',
})
export class WalletDetails {
  readonly wallet = input.required<TrackedWallet>();
  readonly history = input<WalletHistory | undefined>();
  readonly hawkfiFee = input(0);

  protected readonly settings = inject(SettingsService);
  protected readonly personal = inject(PersonalService);
  private readonly wallets = inject(WalletsStore);
  protected readonly editingLabel = this.wallets.editingLabel;
  protected readonly confirmRemove = this.wallets.confirmRemove;
  protected readonly askRemove = this.wallets.askRemove.bind(this.wallets);
  protected readonly doRemove = this.wallets.doRemove.bind(this.wallets);
  protected readonly progressPct = progressPct;
  protected readonly usd = usd;
  protected readonly dayText = dayText;
}
