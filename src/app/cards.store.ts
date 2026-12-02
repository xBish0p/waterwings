import { Injectable, effect, inject, untracked } from '@angular/core';
import { PositionsStore } from './positions.store';
import { PositionsRefreshService } from './positions-refresh.service';
import { UiPrefsStore } from './ui-prefs.store';
import { AlertsStore } from './alerts.store';
import { cardDomId, holdingId } from './cards';

/**
 * Which position cards are open: a card's own toggle (opening one with a Close alarm acknowledges it),
 * Expand all / Collapse all (remembered, so new positions open or stay closed to match), and bringing
 * a card up from its alarm's notification. The open set itself is PositionsStore's `expanded`.
 */
@Injectable({ providedIn: 'root' })
export class CardsStore {
  private readonly positions = inject(PositionsStore);
  private readonly refresh = inject(PositionsRefreshService);
  private readonly uiPrefs = inject(UiPrefsStore);
  private readonly alerts = inject(AlertsStore);

  /** Rows already opened by the remembered default (so closing one by hand keeps it closed). */
  private readonly autoOpened = new Set<string>();

  /** Expand all (true) or Collapse all (false), remembered for new positions. */
  setCardsOpen(open: boolean): void {
    const rows = this.refresh.assessments().map((a) => holdingId(a.holding));
    rows.forEach((id) => this.autoOpened.add(id));
    this.positions.expanded.set(open ? new Set(rows) : new Set());
    this.uiPrefs.setCardsOpenDefault(open);
  }

  /** Opens new positions when the remembered default is "all open". */
  openNewCards(): void {
    if (!this.uiPrefs.cardsOpenDefault()) return;
    const fresh = this.refresh.assessments().map((a) => holdingId(a.holding)).filter((id) => !this.autoOpened.has(id));
    if (!fresh.length) return;
    fresh.forEach((id) => this.autoOpened.add(id));
    this.positions.expanded.update((s) => new Set([...s, ...fresh]));
  }

  /**
   * New positions open or stay closed to match Expand all / Collapse all, on every new list of
   * positions. Call from a component's constructor: the effect belongs to it (App's, via AppStartup).
   */
  startOpeningNew(): void {
    effect(() => {
      this.refresh.assessments();
      untracked(() => this.openNewCards());
    });
  }

  /** Opens or closes a card; opening a card with a Close alarm acknowledges it. */
  toggle(id: string): void {
    this.alerts.acknowledge(id);
    this.positions.expanded.update((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  }

  /** Brings up a position's card (Positions tab, opened) and acknowledges its alarm. */
  openCard(rowId: string): void {
    this.uiPrefs.setTab('positions');
    this.positions.expanded.update((s) => new Set(s).add(rowId));
    this.alerts.acknowledge(rowId);
    setTimeout(() => document.getElementById(`card-${cardDomId(rowId)}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 50);
  }
}
