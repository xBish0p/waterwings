import { ChangeDetectionStrategy, Component, computed, inject, output, signal } from '@angular/core';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmCardImports } from '@spartan-ng/helm/card';
import { Assessment, Verdict } from '../models';
import { SettingsService } from '../settings.service';
import { PositionsRefreshService } from '../positions-refresh.service';
import { holdingId } from '../cards';
import { PositionCard } from '../position-card/position-card';
import { ShellNav } from '../shell/shell-nav';
import { AlertsBox } from './alerts-box';
import { VerdictFilter } from './verdict-filter';
import { WalletErrors } from './wallet-errors';
import { PositionsEmpty } from './positions-empty';

/**
 * The Positions tab: the wallets line, the alerts box, the verdict filter, wallet errors, the empty
 * state and the card grid. The filter lives here (the filter bar sets it, the grid reads it).
 */
@Component({
  selector: 'app-positions-tab',
  templateUrl: './positions-tab.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HlmButton, HlmCardImports, PositionCard, AlertsBox, VerdictFilter, WalletErrors, PositionsEmpty],
  // Its parts are the tab panel's own children (the panel sets the column gap).
  host: { class: 'contents' },
})
export class PositionsTab {
  protected readonly settings = inject(SettingsService);
  private readonly assessments = inject(PositionsRefreshService).assessments;
  private readonly nav = inject(ShellNav);

  /** Expand all / Collapse all: App remembers it and opens new positions to match. */
  readonly cardsOpen = output<boolean>();

  protected readonly filter = signal<Verdict | 'All'>('All');

  /** How many tracked wallets are HawkFi ones. */
  protected readonly hawkfiCount = computed(() => this.settings.wallets().filter((w) => w.hawkfi).length);

  /** The cards shown: Close first, then Watch, then Hold, biggest first within each. */
  protected readonly visible = computed(() => {
    const f = this.filter();
    const order: Record<Verdict, number> = { Close: 0, Watch: 1, Hold: 2 };
    return this.assessments()
      .filter((a) => f === 'All' || a.verdict === f)
      .sort((a, b) => order[a.verdict] - order[b.verdict] || b.holding.balancesUsd - a.holding.balancesUsd);
  });

  protected rowId(a: Assessment): string {
    return holdingId(a.holding);
  }

  protected manageWallets(add = false): void {
    this.nav.manageWallets(add);
  }
}
