import type { SourceTally } from '../pools-feed';
import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmSpinnerImports } from '@spartan-ng/helm/spinner';
import { SettingsService } from '../settings.service';
import { isOpenCall } from '../check-log';
import { checkPoolLink, gmgnUrl } from '../links';
import { usdShort } from '../poolcheck';
import { smartLine } from '../smart-lp';
import { tingChips } from '../ting-fields';
import { FeedRow, PoolsHost } from './pools-host';

/**
 * One token in the Pools sidebar: its newest check's call and how it turned out, warnings, age and
 * links, and when opened the figures, the timeline and the actions. OnPush with its row as a signal
 * input, so a row only redraws when its own check (or what it reads) changes.
 */
@Component({
  // The host is the list item itself, so the list stays a plain ul > li.
  selector: 'li[app-pool-row]',
  templateUrl: './pool-row.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HlmButton, HlmSpinnerImports],
  host: {
    class: 'group flex flex-col rounded-md border-l-2 border-l-transparent px-2 py-1 text-sm hover:bg-muted/50 focus-within:bg-muted/50',
    '[class.border-l-hold]': 'isOpen() || !!earlier()',
    '[class.bg-hold-bg]': 'isOpen()',
    // A new Open call is ringed and pulses for two minutes.
    '[class.ring-1]': 'fresh()',
    '[class.ring-hold]': 'fresh()',
    // Drawn inside the row: the scrolling list clips anything outside it (the top row's ring went under the tabs).
    '[class.ring-inset]': 'fresh()',
    '[class.animate-pulse]': 'fresh()',
  },
})
export class PoolRow {
  readonly row = input.required<FeedRow>();

  protected readonly host = inject(PoolsHost);
  private readonly settings = inject(SettingsService);

  // The row's figures, worked out once and kept until its check or what they read changes.
  private readonly p = computed(() => this.row().latest);
  protected readonly isOpen = computed(() => isOpenCall(this.p()));
  protected readonly fresh = computed(() => this.isOpen() && this.host.clock() - this.p().t < 120_000);
  protected readonly quickM = computed(() => {
    const p = this.p();
    return p.calls ? this.host.quickMark(p) : this.host.markOf(p.verdict, p.id, p.plan?.depositSol, 240);
  });
  protected readonly holdM = computed(() => {
    const p = this.p();
    return p.calls ? this.host.holdMark(p) : this.host.markOf(p.verdict, p.id, p.plan?.depositSol, 1440);
  });
  protected readonly tingOf = computed(() => this.host.rowTing(this.p()));
  protected readonly call = computed(() => this.host.callText(this.p()));
  protected readonly earlier = computed(() => (!this.isOpen() && this.row().openP ? this.row().openP : undefined));
  protected readonly warnings = computed(() => this.host.checkWarnings(this.p()));
  protected readonly link = computed(() => checkPoolLink(this.p().pool, this.settings.wallets()));
  protected readonly mcap = computed(() => {
    const rt = this.tingOf();
    return this.p().plan?.mcap ?? (rt && !rt.earlier ? rt.stats?.fields?.mcapUsd : undefined);
  });

  // The page's parts the template calls by name.
  protected readonly timelineOpen = this.host.timelineOpen;
  protected readonly checkingPool = this.host.checkingPool;
  protected readonly checkBusy = this.host.checkBusy;
  protected readonly sourceIcon = this.host.sourceIcon;
  /** The hover text: each alert or check with its source and time, newest first. */
  protected sourcesTip(s: SourceTally): string {
    const head = s.recent >= 2 ? `${s.recent} different sources flagged this token lately (cross-confirmed). ` : '';
    return head + s.items.slice(0, 12).map((i) => `${this.host.sourceName[i.source] ?? i.source} ${this.host.age(i.t)} ago`).join(' · ');
  }
  protected readonly sourceName = this.host.sourceName;
  protected readonly age: PoolsHost['age'] = (ms) => this.host.age(ms);
  protected readonly shortAge: PoolsHost['shortAge'] = (ms) => this.host.shortAge(ms);
  protected readonly clockTime: PoolsHost['clockTime'] = (t) => this.host.clockTime(t);
  protected readonly markWord: PoolsHost['markWord'] = (m) => this.host.markWord(m);
  protected readonly shortCall: PoolsHost['shortCall'] = (c) => this.host.shortCall(c);
  protected readonly quickMark: PoolsHost['quickMark'] = (p) => this.host.quickMark(p);
  protected readonly holdMark: PoolsHost['holdMark'] = (p) => this.host.holdMark(p);
  protected readonly recentTip: PoolsHost['recentTip'] = (r) => this.host.recentTip(r);
  protected readonly toggleTimeline: PoolsHost['toggleTimeline'] = (id) => this.host.toggleTimeline(id);
  protected readonly foldedOf: PoolsHost['foldedOf'] = (id) => this.host.foldedOf(id);
  protected readonly sharedCount: PoolsHost['sharedCount'] = (fa) => this.host.sharedCount(fa);
  protected readonly timelineOf: PoolsHost['timelineOf'] = (p) => this.host.timelineOf(p);
  protected readonly timelineText: PoolsHost['timelineText'] = (items) => this.host.timelineText(items);
  protected readonly checkById: PoolsHost['checkById'] = (id) => this.host.checkById(id);
  protected readonly openCheck: PoolsHost['openCheck'] = (p) => this.host.openCheck(p);
  protected readonly recheckRow: PoolsHost['recheckRow'] = (r) => this.host.recheckRow(r);
  protected readonly removeRow: PoolsHost['removeRow'] = (p) => this.host.removeRow(p);

  // Formatting and links (pure).
  protected readonly smartLine = smartLine;
  protected readonly gmgnUrl = gmgnUrl;
  protected readonly usdShort = usdShort;
  protected readonly tingChips = tingChips;
  /** If an icon image can't load, show its text label instead. */
  protected iconFailed(e: Event): void {
    const img = e.target as HTMLImageElement;
    img.hidden = true;
    const label = img.nextElementSibling as HTMLElement | null;
    if (label) label.hidden = false;
  }
}
