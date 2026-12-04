import { Injectable, effect, inject, signal, untracked } from '@angular/core';
import { PoolCheckService } from './pool-check.service';
import { ChecksFeedStore } from './checks-feed.store';
import { UiPrefsStore } from './ui-prefs.store';
import { CheckPlan } from './poolcheck';
import { isOpenCall } from './check-log';
import { HistoryStore } from './history.store';

/** A check as the Pools card and the search box hand it over. */
export type CheckRef = { id: string; pool: string; mint?: string; plan?: unknown };

/**
 * Opening and re-running past checks from anywhere (the Pools card, the search box): the Pool check
 * tab with the check's inputs back in the form and its log shown, the re-check queue while a check
 * runs, and the element briefly highlighted afterwards so it's obvious where the result is.
 */
@Injectable({ providedIn: 'root' })
export class CheckActions {
  private readonly pc = inject(PoolCheckService);
  private readonly feed = inject(ChecksFeedStore);
  private readonly uiPrefs = inject(UiPrefsStore);
  private readonly history = inject(HistoryStore);

  /** The element briefly highlighted after an action ('check-panel', 'log-<id>'). */
  readonly revealed = signal('');

  /**
   * Opens a check from the Pools card: the Pool check tab with that check's saved result open in
   * the log, scrolled into view and briefly highlighted (the card can be far from it on a narrow
   * window).
   */
  openCheck(p: CheckRef): void {
    // Opening a check counts as seeing its token's Open calls.
    const tok = p.mint ?? p.pool;
    this.feed.markOpensSeen(this.feed.recentChecks().map((r) => r.latest).filter((x) => (x.mint ?? x.pool) === tok && isOpenCall(x)).map((x) => x.id));
    this.loadCheck({ latest: p });
    this.feed.logOpen.update((s) => new Set(s).add(p.id));
    this.reveal(`log-${p.id}`);
  }

  /** Re-check from the Pools card: your own check, so the Pool check panel opens and comes into view. */
  recheckRow(r: { latest: any }): void {
    if (this.pc.checkBusy()) {
      this.feed.queueRecheck(r);
      return;
    }
    void this.recheck(r);
    this.reveal('check-panel');
  }

  private reveal(id: string): void {
    this.revealed.set(id);
    setTimeout(() => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
    setTimeout(() => this.revealed() === id && this.revealed.set(''), 2500);
  }

  /** Puts a past check's inputs back into the form. */
  loadCheck(row: { latest: any }): void {
    this.uiPrefs.setTab('check');
    this.history.showing.set(false);
    // Shows the token's check log without running a new check; the live result stays only if it's
    // for the same pool.
    if (this.pc.checkResult()?.a.holding.poolAddress !== row.latest.pool) this.pc.checkResult.set(undefined);
    this.feed.showLog(row.latest.pool, row.latest.mint);
    this.pc.checkInput = row.latest.pool;
    const plan: CheckPlan | undefined = row.latest.plan;
    if (plan) {
      this.pc.checkDepositSol = plan.depositSol;
      this.pc.checkBins = plan.bins;
      this.pc.checkShape = plan.shape;
    }
  }

  async recheck(row: { latest: any }): Promise<void> {
    this.loadCheck(row);
    await this.pc.poolCheck();
  }

  /**
   * Re-checks asked for while a check runs wait their turn (queue in ChecksFeedStore) and run here
   * when it's done. Call from a component's constructor: the effect belongs to it (App's, via AppStartup).
   */
  startRecheckDrain(): void {
    effect(() => {
      if (this.pc.checkBusy() || !this.feed.queuedRecheck()) return;
      const next = this.feed.nextRecheck();
      if (next) untracked(() => void this.recheck(next));
    });
  }
}
