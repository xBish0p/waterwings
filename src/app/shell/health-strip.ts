import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { SettingsService } from '../settings.service';
import { PositionsStore } from '../positions.store';
import { WalletsStore } from '../wallets.store';
import { UsageStore } from '../usage.store';
import { RateGate } from '../rate-gate';

/** One line of the health strip. */
export interface HealthLine {
  tone: 'close' | 'watch';
  text: string;
}

/** What's down or paused right now, in words, under the header (instead of silent fallbacks). */
@Component({
  selector: 'app-health-strip',
  templateUrl: './health-strip.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'contents' },
})
export class HealthStrip {
  private readonly settings = inject(SettingsService);
  private readonly clock = inject(PositionsStore).clock;
  private readonly walletErrors = inject(WalletsStore).walletErrors;

  /** Whether the journal server answers (undefined until the first ping; pinged every 30 s by AppStartup). */
  private readonly journalUp = inject(UsageStore).journalUp;

  /** The journal server, rate-limit pauses, and wallets that couldn't be read. */
  protected readonly health = computed(() => {
    const now = this.clock();
    const lines: HealthLine[] = [];
    if (this.journalUp() === false) lines.push({ tone: 'close', text: 'Journal server not running: start npm start. TP, history, logs and checks are paused.' });
    const paused = new Map<string, number>();
    for (const g of RateGate.all) if (g.pausedUntil > now) paused.set(g.host, Math.max(paused.get(g.host) ?? 0, g.pausedUntil));
    for (const [host, until] of paused) lines.push({ tone: 'watch', text: `${host} is rate limiting the app: paused until ${new Date(until).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}${/Gecko/.test(host) ? ' (candles and live volume wait)' : /Meteora/.test(host) ? ' (history waits)' : ''}.` });
    const ws = this.settings.wallets().length;
    if (ws && this.walletErrors().length >= ws) lines.push({ tone: 'close', text: 'No wallet could be read this refresh (Meteora or the network not answering): positions shown are the last good ones.' });
    return lines;
  });
}
