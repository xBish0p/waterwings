import { DestroyRef, Injectable, inject, signal } from '@angular/core';
import { HoldersService } from './holders.service';
import { HIDDEN_LIVE_MS, PositionsRefreshService } from './positions-refresh.service';
import { AlertsStore } from './alerts.store';
import { GROUP_LABEL } from './exitwatch';
import { holdingId } from './cards';
import { tokenMint } from './links';

/**
 * The cluster / sniper sell-off watch on held positions (exitwatch.ts, samples in HoldersService):
 * one pass every 15 s (each token polled every 45 s held, 2 min checked), an alert when a watched
 * group starts selling, and a re-assess so the cards pick it up.
 */
@Injectable({ providedIn: 'root' })
export class SellOffWatch {
  private readonly holders = inject(HoldersService);
  private readonly refresh = inject(PositionsRefreshService);
  private readonly alerts = inject(AlertsStore);

  /** Bumped when the watch has new samples, so the sidebar re-reads them. */
  readonly exitVersion = signal(0);
  /** The last level alerted per position and group. */
  private readonly exitLevels = new Map<string, string>();

  /** A token's watched groups that are selling, adding or out (the Pools sidebar). */
  exitsOf(mint: string | undefined) {
    this.exitVersion();
    return this.holders.exits(mint).filter((x) => x.level === 'close' || x.level === 'watch' || x.level === 'adding' || x.level === 'out');
  }

  /** Every 15 s (slower while the tab is hidden). Call from a component's constructor. */
  start(destroyRef: DestroyRef): void {
    const exitTimer = setInterval(() => this.refresh.whenDue('exit', HIDDEN_LIVE_MS) && this.tick().catch(() => undefined), 15_000);
    destroyRef.onDestroy(() => clearInterval(exitTimer));
  }

  /** Polls watched cluster / sniper groups; alerts on held positions when a group starts selling. */
  async tick(): Promise<void> {
    const raw = this.refresh.raw;
    const held = new Map<string, number | undefined>();
    for (const h of raw?.holdings ?? []) {
      const mint = tokenMint(h);
      if (mint) held.set(mint, raw?.risks.get(mint)?.tokenCreatedAt);
    }
    const polled = await this.holders.tick(held);
    if (!polled.length) return;
    this.exitVersion.update((v) => v + 1);
    for (const a of this.refresh.assessments()) {
      const mint = tokenMint(a.holding);
      if (!mint || !polled.includes(mint)) continue;
      for (const x of this.holders.exits(mint)) {
        const key = `${holdingId(a.holding)}|${x.kind}`;
        if (x.level === this.exitLevels.get(key)) continue;
        this.exitLevels.set(key, x.level);
        const pair = `${a.holding.tokenX}-${a.holding.tokenY}`;
        if (x.level === 'close') this.alerts.notify(key, 'close', `${GROUP_LABEL[x.kind]} selling: ${pair}`, x.text, 'sell-off');
        else if (x.level === 'watch') this.alerts.notify(key, 'close-soon', x.kind === 'dev' ? `Dev's first sell: ${pair}` : `${GROUP_LABEL[x.kind]} starting to sell: ${pair}`, x.text, 'sell-off');
        if (x.level === 'close' || x.level === 'watch') this.refresh.stEvent(a);
      }
    }
    this.refresh.reassess();
  }
}
