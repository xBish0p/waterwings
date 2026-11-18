import { HlmSwitchImports } from '@spartan-ng/helm/switch';
import { ChangeDetectionStrategy, Component, ElementRef, afterRenderEffect, inject, signal, viewChild } from '@angular/core';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmCardImports } from '@spartan-ng/helm/card';
import { HlmSpinnerImports } from '@spartan-ng/helm/spinner';
import { TingService } from '../ting.service';
import { PoolRow } from './pool-row';
import { PoolsHost } from './pools-host';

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

  // The page's parts, under the names the template has always used.
  protected readonly railFolded = this.host.railFolded;
  protected readonly activeChecks = this.host.activeChecks;
  protected readonly userChecks = this.host.userChecks;
  protected readonly newOpens = this.host.newOpens;
  protected readonly recentChecks = this.host.recentChecks;
  protected readonly missedOpens = this.host.missedOpens;
  protected readonly pendingSummary = this.host.pendingSummary;
  protected readonly checkingName = this.host.checkingName;
  protected readonly queuedRecheck = this.host.queuedRecheck;
  protected readonly feedFilter = this.host.feedFilter;
  protected readonly feedFilters = this.host.feedFilters;
  protected readonly removedRow = this.host.removedRow;
  protected readonly feedRows = this.host.feedRows;
  protected readonly skippedRows = this.host.skippedRows;
  protected readonly skipsOpen = this.host.skipsOpen;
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
  protected readonly checksAtEnd = this.host.checksAtEnd;
  protected readonly setRailFolded: PoolsHost['setRailFolded'] = (v) => this.host.setRailFolded(v);
  protected readonly tingState: PoolsHost['tingState'] = () => this.host.tingState();
  protected readonly toggleTing: PoolsHost['toggleTing'] = () => this.host.toggleTing();
  protected readonly toggleSmartLp: PoolsHost['toggleSmartLp'] = () => this.host.toggleSmartLp();
  protected readonly markOpensSeen: PoolsHost['markOpensSeen'] = (ids) => this.host.markOpensSeen(ids);
  protected readonly openCheck: PoolsHost['openCheck'] = (p) => this.host.openCheck(p);
  protected readonly age: PoolsHost['age'] = (ms) => this.host.age(ms);
  protected readonly shortAge: PoolsHost['shortAge'] = (ms) => this.host.shortAge(ms);
  protected readonly callText: PoolsHost['callText'] = (p) => this.host.callText(p);
  protected readonly checkAlertNow: PoolsHost['checkAlertNow'] = (id) => this.host.checkAlertNow(id);
  protected readonly undoRemoveRow: PoolsHost['undoRemoveRow'] = () => this.host.undoRemoveRow();
}
