import { DestroyRef, Injectable, effect, inject, signal, untracked } from '@angular/core';
import { ST_PAUSE_SHARE, asOf } from './st-budget';
import { StService } from './st.service';
import { RpcBudgetService } from './rpc-budget.service';
import { GmgnService } from './gmgn.service';
import { PositionsStore } from './positions.store';
import { geckoGate } from './gecko';
import { postJson, rpcGate, rpcStats } from './http';
import { UsageRow, usage } from './usage';

/**
 * API usage and rate limits for Settings and the header: Solana Tracker, backup RPC and GMGN budgets,
 * the per-source call table (refreshed every 10 seconds while Settings is open), the journal server's
 * GeckoTerminal budget, the "rate limited" note while a shared gate is paused, whether the journal
 * server answers (the health strip), and the 10-minute usage log to the journal.
 */
@Injectable({ providedIn: 'root' })
export class UsageStore {
  /** Solana Tracker calls and budget. */
  readonly st = inject(StService);
  readonly rpcBudget = inject(RpcBudgetService);
  private readonly gmgnService = inject(GmgnService);
  /** The shared clock (PositionsStore), so limitNote refreshes with it. */
  private readonly clock = inject(PositionsStore).clock;

  readonly stAsOf = asOf;
  readonly stPauseShare = ST_PAUSE_SHARE;
  stPeriodStart(): string {
    return new Date(this.st.usage().periodStart).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  }

  /** "GeckoTerminal rate limited, retrying after 10:42:05 PM" while a shared gate is paused (refreshed by the clock). */
  limitNote(): string | undefined {
    const now = this.clock() && Date.now();
    const notes: string[] = [];
    if (geckoGate.pausedUntil > now) notes.push(`GeckoTerminal rate limited, retrying after ${new Date(geckoGate.pausedUntil).toLocaleTimeString()}`);
    if (rpcGate.pausedUntil > now) {
      // With a backup RPC under budget, the public RPC's pause just means the backup is answering.
      notes.push(this.rpcBudget.configured && this.rpcBudget.gate().ok ? `Public RPC rate limited, using ${this.rpcBudget.name()}` : `Solana RPC rate limited, retrying after ${new Date(rpcGate.pausedUntil).toLocaleTimeString()}`);
    }
    return notes.length ? notes.join(' · ') : undefined;
  }

  readonly rpcStats = rpcStats;
  rpcPeriodStart(): string {
    return new Date(this.rpcBudget.usage().periodStart).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  }

  /** API usage by source (Settings), refreshed every 10 seconds while Settings is open. */
  readonly usageRows = signal<UsageRow[]>([]);
  readonly usageSpan = signal(1);
  /** The journal server's GeckoTerminal budget (every tab and copy of the app on this machine). */
  readonly gtServer = signal<{ sent: number; cached: number; limited: number; busy?: number } | undefined>(undefined);
  readonly usageOpen = signal<Set<string>>(new Set());
  toggleUsage(source: string): void {
    const n = new Set(this.usageOpen());
    if (n.has(source)) n.delete(source);
    else n.add(source);
    this.usageOpen.set(n);
  }
  refreshUsage(): void {
    this.usageRows.set(usage.report());
    this.usageSpan.set(usage.hourSpanMin());
    fetch('/api/journal/gt-stats')
      .then((r) => (r.ok ? r.json() : undefined))
      .then((s) => this.gtServer.set(s && typeof s.sent === 'number' ? s : undefined))
      .catch(() => this.gtServer.set(undefined));
  }
  /** "12/h" scaled to an hour when less than an hour has been seen. */
  perHour(n: number): string {
    const span = this.usageSpan();
    return span >= 60 ? `${n}` : `${Math.round((n * 60) / span)}`;
  }

  /** GMGN calls sent this session and their weight, for Settings. */
  gmgnUsage(): string {
    const c = this.gmgnService.client;
    const off = [...c.unavailable.values()];
    return `${c.sent} calls (weight ${c.sentWeight}) this session${off.length ? `; not on your plan: ${off.join(' ')}` : ''}`;
  }

  /**
   * Refresh the usage table while `isOpen()` (the Settings tab): at once when it opens, then every
   * 10 seconds while the page is visible. Call from the component's constructor: the effect and the
   * timer's cleanup belong to that component.
   */
  startAutoRefresh(isOpen: () => boolean): void {
    const timer = setInterval(() => isOpen() && !document.hidden && this.refreshUsage(), 10_000);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
    effect(() => isOpen() && untracked(() => this.refreshUsage()));
  }

  /** Whether the journal server answers (undefined until the first check). */
  readonly journalUp = signal<boolean | undefined>(undefined);
  async pingJournal(): Promise<void> {
    try {
      // A route that answers 404 for an unknown id when the server is up; the dev proxy fails when it's down.
      const r = await fetch('/api/journal/personal/0000000000000000');
      this.journalUp.set(r.status === 200 || r.status === 404);
    } catch {
      this.journalUp.set(false);
    }
  }

  /** The last 10 whole minutes of outside calls go to the journal (counts only; run every 10 minutes). */
  logRecentUsage(): void {
    const to = Math.floor(Date.now() / 60_000);
    const rows = usage.between(to - 10, to).filter((r) => !r.source.startsWith('Journal'));
    if (rows.length) void postJson(`${location.origin}/api/journal/api-usage`, rows.map((r) => ({ id: `${to}:${r.source}:${r.purpose}`, t: to * 60_000, minutes: 10, hidden: document.hidden || undefined, ...r }))).catch(() => undefined);
  }
}
