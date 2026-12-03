import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmBadge } from '@spartan-ng/helm/badge';
import { HlmSpinnerImports } from '@spartan-ng/helm/spinner';
import { SettingsService } from '../settings.service';
import { PositionsStore } from '../positions.store';
import { CheckResult, fillingText } from '../pool-check.service';
import { checkPoolLink, gmgnUrl, meteoraUrl, tokenMint } from '../links';
import { usdShort } from '../poolcheck';
import { feeTagText, tingLine } from '../ting-fields';
import { iconFailed, poolLabel, when } from '../format';

/**
 * The result's header: the "as saved" note, the token's logo, the name, market cap, token and pool
 * age, pool label and TVL, where the check came from, GMGN's state, the GMGN / HawkFi / Meteora links,
 * the fill-in line (live only) and Ting's figures. Pool sanity and Known LPs are in the expanders.
 */
@Component({
  selector: 'app-result-header',
  templateUrl: './result-header.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HlmButton, HlmBadge, HlmSpinnerImports],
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
  /** The checked token's risk record (not SOL's). */
  private readonly token = computed(() => {
    const cr = this.result();
    const m = tokenMint(cr.a.holding);
    return cr.a.risks.find((r) => r.mint === m);
  });
  /** Logos that failed to load, so their token shows initials instead. */
  private readonly failedLogos = signal<ReadonlySet<string>>(new Set());
  protected readonly logo = computed(() => {
    const l = this.token()?.logo;
    return l && !this.failedLogos().has(l) ? l : undefined;
  });
  protected readonly initials = computed(() => (this.token()?.symbol ?? this.result().name).replace(/[^A-Za-z0-9]/g, '').slice(0, 2).toUpperCase());
  /** "Token 6h old · pool 55m", from Jupiter's creation time and the pool's. */
  protected readonly ages = computed(() => {
    const t = this.token()?.tokenCreatedAt;
    const p = this.result().a.pool?.createdAt;
    const parts = [t ? `token ${this.positions.age(t)} old` : '', p ? `pool ${this.positions.age(p)} old` : ''].filter(Boolean).join(' · ');
    return parts.charAt(0).toUpperCase() + parts.slice(1);
  });
  protected logoFailed(url: string): void {
    this.failedLogos.update((s) => new Set(s).add(url));
  }
  protected age(ms: number | undefined): string {
    return this.positions.age(ms);
  }
}
