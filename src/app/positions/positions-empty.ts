import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmCardImports } from '@spartan-ng/helm/card';
import { SettingsService } from '../settings.service';
import { PositionsRefreshService } from '../positions-refresh.service';
import { ShellNav } from '../shell/shell-nav';

/** What the Positions tab says while it has no cards: fetching, none open, or how to start. */
@Component({
  selector: 'app-positions-empty',
  templateUrl: './positions-empty.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HlmButton, HlmCardImports],
  host: { class: 'contents' },
})
export class PositionsEmpty {
  protected readonly settings = inject(SettingsService);
  private readonly refresh = inject(PositionsRefreshService);
  private readonly nav = inject(ShellNav);
  protected readonly assessments = this.refresh.assessments;
  protected readonly loading = this.refresh.loading;
  protected readonly lastRun = this.refresh.lastRun;

  protected manageWallets(add = false): void {
    this.nav.manageWallets(add);
  }
}
