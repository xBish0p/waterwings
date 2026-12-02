import { HlmSwitchImports } from '@spartan-ng/helm/switch';
import { ChangeDetectionStrategy, Component, ElementRef, afterRenderEffect, inject, signal, viewChild } from '@angular/core';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmCardImports } from '@spartan-ng/helm/card';
import { HlmSpinnerImports } from '@spartan-ng/helm/spinner';
import { TingService } from '../ting.service';
import { ChecksFeedStore } from '../checks-feed.store';
import { IncomingAlertsService } from '../incoming-alerts.service';
import { PositionsStore } from '../positions.store';
import { UiPrefsStore } from '../ui-prefs.store';
import { PoolRow } from './pool-row';
import { PoolsHost } from './pools-host';
import { Prediction } from '../learn';

/**
 * The Pools sidebar: the folded rail, the Telegram reader's state, Missed Opens and the queue line,
 * the filters and one PoolRow per token. OnPush: it redraws when the feed or its own state changes,
 * not on every update of the page.
 */
@Component({
  selector: 'app-pools-sidebar',
  templateUrl: './pools-sidebar.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HlmSwitchImports, PoolRow, HlmButton, HlmCardImports, HlmSpinnerImports],
  // Its rail and card are the aside's own children (the aside sets the column width).
  host: { class: 'contents' },
})
export class PoolsSidebar {
  protected readonly host = inject(PoolsHost);
  protected readonly ting = inject(TingService);
  private readonly feed = inject(ChecksFeedStore);
  private readonly incoming = inject(IncomingAlertsService);
  private readonly positions = inject(PositionsStore);
  private readonly uiPrefs = inject(UiPrefsStore);

  // The page's parts, under the names the template has always used.
  protected readonly railFolded = this.uiPrefs.railFolded;
  protected readonly activeChecks = this.host.activeChecks;
  protected readonly userChecks = this.host.userChecks;
  protected readonly newOpens = this.host.newOpens;
  protected readonly recentChecks = this.feed.recentChecks;
  protected readonly missedOpens = this.feed.missedOpens;
  protected readonly pendingSummary = this.feed.pendingSummary;
  protected readonly checkingName = this.host.checkingName;
  protected readonly queuedRecheck = this.feed.queuedRecheck;
  protected readonly feedFilter = this.feed.feedFilter;
  protected readonly feedFilters = this.feed.feedFilters;
  protected readonly removedRow = this.feed.removedRow;
  protected readonly feedRows = this.feed.feedRows;
  protected readonly skippedRows = this.feed.skippedRows;
  protected readonly skipsOpen = this.feed.skipsOpen;
  private readonly checksList = viewChild<ElementRef<HTMLElement>>('checksList');
  /** The fade at the list's foot: only while it overflows and isn't scrolled to the end. */
  protected readonly fadeOn = signal(false);
  private readonly fadeWatch = afterRenderEffect(() => {
    const el = this.checksList()?.nativeElement;
    // Read on every change of the rows, the filter, the skipped rows and the scroll position.
    this.feedRows();
    this.skipsOpen();
    const atEnd = this.checksAtEnd();
    this.fadeOn.set(!!el && el.scrollHeight > el.clientHeight + 4 && !(atEnd && el.scrollTop > 0));
  });
  protected readonly checksAtEnd = this.feed.checksAtEnd;
  protected readonly setRailFolded = (v: boolean) => this.uiPrefs.setRailFolded(v);
  protected readonly tingState = () => this.incoming.tingState();
  protected readonly toggleTing = () => this.incoming.toggleTing();
  protected readonly toggleSmartLp = () => this.incoming.toggleSmartLp();
  protected readonly markOpensSeen = (ids: string[]) => this.feed.markOpensSeen(ids);
  protected readonly openCheck: PoolsHost['openCheck'] = (p) => this.host.openCheck(p);
  protected readonly age = (ms: number | undefined) => this.positions.age(ms);
  protected readonly shortAge = (ms: number) => this.feed.shortAge(ms);
  protected readonly callText = (p: Prediction) => this.feed.callText(p);
  protected readonly checkAlertNow = (id: number) => this.incoming.checkAlertNow(id);
  protected readonly undoRemoveRow = () => this.feed.undoRemoveRow();
}
