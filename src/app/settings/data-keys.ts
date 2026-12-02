import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmCardImports } from '@spartan-ng/helm/card';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmLabel } from '@spartan-ng/helm/label';
import { HlmNativeSelectImports } from '@spartan-ng/helm/native-select';
import { Thresholds } from '../models';
import { PositionsRefreshService } from '../positions-refresh.service';
import { RpcBudgetService } from '../rpc-budget.service';
import { SettingsService } from '../settings.service';
import { StService } from '../st.service';
import { TokenRiskService } from '../token-risk.service';
import { UsageStore } from '../usage.store';
import { KeyName, withKey, withThreshold } from './settings-edit';

/** Settings → Data keys: Solana Tracker, Jupiter, GMGN and RPC keys, with their credit budgets and use. */
@Component({
  selector: 'app-data-keys',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, HlmButton, HlmCardImports, HlmInput, HlmLabel, HlmNativeSelectImports],
  host: { class: 'contents' },
  templateUrl: './data-keys.html',
})
export class DataKeys {
  protected readonly settings = inject(SettingsService);
  protected readonly st = inject(StService);
  protected readonly rpcBudget = inject(RpcBudgetService);
  private readonly usageStore = inject(UsageStore);
  private readonly tokenRisk = inject(TokenRiskService);
  private readonly refresh = inject(PositionsRefreshService);
  /** Keys shown in clear (they're masked by default). */
  protected readonly showKeys = signal(false);
  protected readonly stPauseShare = this.usageStore.stPauseShare;
  protected readonly rpcStats = this.usageStore.rpcStats;
  protected readonly stPeriodStart = this.usageStore.stPeriodStart.bind(this.usageStore);
  protected readonly rpcPeriodStart = this.usageStore.rpcPeriodStart.bind(this.usageStore);
  protected readonly gmgnUsage = this.usageStore.gmgnUsage.bind(this.usageStore);

  protected setThreshold(key: keyof Thresholds, value: number): void {
    this.settings.thresholds.update((t) => withThreshold(t, key, value));
    this.refresh.reassess();
  }

  protected setKey(key: KeyName, value: string): void {
    this.settings.keys.update((k) => withKey(k, key, value));
    this.tokenRisk.clearCache();
  }
}
