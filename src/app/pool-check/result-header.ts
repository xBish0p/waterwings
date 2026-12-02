import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmBadge } from '@spartan-ng/helm/badge';
import { HlmSpinnerImports } from '@spartan-ng/helm/spinner';
import { SettingsService } from '../settings.service';
import { PositionsStore } from '../positions.store';
import { CheckResult, fillingText, tokenMint } from '../pool-check.service';
import { KnownLpsLine } from '../known-lps/known-lps-line';
import { checkPoolLink, gmgnUrl, meteoraUrl } from '../links';
import { usdShort } from '../poolcheck';
import { feeTagText, tingLine } from '../ting-fields';
import { iconFailed, poolLabel, when } from './check-format';

/**
 * The result's header: the "as saved" note, the name, market cap and pool label, where the check came
 * from, GMGN's state, pool sanity, Known LPs and the fill-in line (live only), Ting's figures, and the
 * GMGN / HawkFi / Meteora links.
 */
@Component({
  selector: 'app-result-header',
  templateUrl: './result-header.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DecimalPipe, HlmButton, HlmBadge, HlmSpinnerImports, KnownLpsLine],
  host: { class: 'contents' },
})
export class ResultHeader {
  private readonly settings = inject(SettingsService);
  private readonly positions = inject(PositionsStore);
  readonly result = input.required<CheckResult>();
  /** When a saved copy was made (the check log); unset for the live result. */
  readonly savedAt = input<number>();

  /** The pool's HawkFi page when a HawkFi wallet is tracked, else Meteora's. */
  protected readonly link = computed(() => checkPoolLink(this.result().a.holding.poolAddress, this.settings.wallets()));
  protected readonly usdShort = usdShort;
  protected readonly poolLabel = poolLabel;
  protected readonly fillingText = fillingText;
  protected readonly tingLine = tingLine;
  protected readonly feeTagText = feeTagText;
  protected readonly tokenMint = tokenMint;
  protected readonly gmgnUrl = gmgnUrl;
  protected readonly meteoraUrl = meteoraUrl;
  protected readonly iconFailed = iconFailed;
  protected readonly when = when;
  protected age(ms: number | undefined): string {
    return this.positions.age(ms);
  }
}
