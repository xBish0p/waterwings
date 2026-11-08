import { ChangeDetectionStrategy, Component, inject, input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmCardImports } from '@spartan-ng/helm/card';
import { HlmInput } from '@spartan-ng/helm/input';
import { isSolanaAddress } from '../settings.service';
import { KnownLpsService } from './known-lps.service';

/** Settings box: LP wallets you add yourself (e.g. from a leaderboard), counted as known winners in Pool check. */
@Component({
  selector: 'app-known-lps-settings',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, HlmButton, HlmCardImports, HlmInput],
  host: { class: 'contents' },
  templateUrl: './known-lps-settings.html',
})
export class KnownLpsSettings {
  protected readonly lps = inject(KnownLpsService);
  /** Masks addresses (privacy mode). */
  readonly mask = input.required<(address: string) => string>();
  protected readonly open = signal(false);
  protected readonly message = signal('');
  protected address = '';

  protected add(): void {
    const a = this.address.trim();
    if (!isSolanaAddress(a)) {
      this.message.set("That isn't a Solana address.");
      return;
    }
    this.lps.addListed(a);
    this.address = '';
    this.message.set('');
    this.open.set(false);
  }
}
