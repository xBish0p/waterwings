import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { HlmCardImports } from '@spartan-ng/helm/card';
import { HlmTableImports } from '@spartan-ng/helm/table';
import { UsageStore } from '../usage.store';

/** Settings → API usage: calls this tab made per source in the last hour, opened per purpose. */
@Component({
  selector: 'app-api-usage',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HlmCardImports, HlmTableImports],
  host: { class: 'contents' },
  templateUrl: './api-usage.html',
})
export class ApiUsage {
  private readonly usageStore = inject(UsageStore);
  protected readonly usageRows = this.usageStore.usageRows;
  protected readonly usageSpan = this.usageStore.usageSpan;
  protected readonly usageOpen = this.usageStore.usageOpen;
  protected readonly gtServer = this.usageStore.gtServer;
  protected readonly toggleUsage = this.usageStore.toggleUsage.bind(this.usageStore);
  protected readonly perHour = this.usageStore.perHour.bind(this.usageStore);
}
