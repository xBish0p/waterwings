import type { SourceTally } from '../pools-feed';
import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmSpinnerImports } from '@spartan-ng/helm/spinner';
import { SettingsService } from '../settings.service';
import { ChecksFeedStore } from '../checks-feed.store';
import { PositionsStore } from '../positions.store';
import { Prediction } from '../learn';
import { TimelineItem } from '../pools-feed';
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
  private readonly feed = inject(ChecksFeedStore);
  private readonly positions = inject(PositionsStore);
  private readonly settings = inject(SettingsService);

  // The row's figures, worked out once and kept until its check or what they read changes.
  private readonly p = computed(() => this.row().latest);
  protected readonly isOpen = computed(() => isOpenCall(this.p()));
  protected readonly fresh = computed(() => this.isOpen() && this.positions.clock() - this.p().t < 120_000);
  protected readonly quickM = computed(() => {
    const p = this.p();
    return p.calls ? this.feed.quickMark(p) : this.feed.markOf(p.verdict, p.id, p.plan?.depositSol, 240);
  });
  protected readonly holdM = computed(() => {
    const p = this.p();
    return p.calls ? this.feed.holdMark(p) : this.feed.markOf(p.verdict, p.id, p.plan?.depositSol, 1440);
  });
  protected readonly tingOf = computed(() => this.feed.rowTing(this.p()));
  protected readonly call = computed(() => this.feed.callText(this.p()));
  protected readonly earlier = computed(() => (!this.isOpen() && this.row().openP ? this.row().openP : undefined));
  protected readonly warnings = computed(() => this.feed.checkWarnings(this.p()));
  protected readonly link = computed(() => checkPoolLink(this.p().pool, this.settings.wallets()));
  protected readonly mcap = computed(() => {
    const rt = this.tingOf();
    return this.p().plan?.mcap ?? (rt && !rt.earlier ? rt.stats?.fields?.mcapUsd : undefined);
  });

  // The page's parts the template calls by name.
  protected readonly timelineOpen = this.feed.timelineOpen;
  protected readonly checkingPool = this.host.checkingPool;
  protected readonly checkBusy = this.host.checkBusy;
  protected readonly sourceIcon = this.feed.sourceIcon;
  /** The hover text: each alert or check with its source and time, newest first. */
  protected sourcesTip(s: SourceTally): string {
    const head = s.recent >= 2 ? `${s.recent} different sources flagged this token lately (cross-confirmed). ` : '';
    return head + s.items.slice(0, 12).map((i) => `${this.feed.sourceName[i.source] ?? i.source} ${this.positions.age(i.t)} ago`).join(' · ');
  }
  protected readonly sourceName = this.feed.sourceName;
  protected readonly age = (ms: number | undefined) => this.positions.age(ms);
  protected readonly shortAge = (ms: number) => this.feed.shortAge(ms);
  protected readonly clockTime = (t: number) => this.feed.clockTime(t);
  protected readonly markWord = (m: string) => this.feed.markWord(m);
  protected readonly shortCall = (c: string) => this.feed.shortCall(c);
  protected readonly quickMark = (p: Prediction) => this.feed.quickMark(p);
  protected readonly holdMark = (p: Prediction) => this.feed.holdMark(p);
  protected readonly recentTip = (r: FeedRow) => this.feed.recentTip(r);
  protected readonly toggleTimeline = (id: string) => this.feed.toggleTimeline(id);
  protected readonly foldedOf = (id: string) => this.feed.foldedOf(id);
  protected readonly sharedCount = (fa: { shared: boolean }[]) => this.feed.sharedCount(fa);
  protected readonly timelineOf = (p: { pool: string; mint?: string }) => this.feed.timelineOf(p);
  protected readonly timelineText = (items: TimelineItem[]) => this.feed.timelineText(items);
  protected readonly checkById = (id: string) => this.feed.checkById(id);
  protected readonly openCheck: PoolsHost['openCheck'] = (p) => this.host.openCheck(p);
  protected readonly recheckRow: PoolsHost['recheckRow'] = (r) => this.host.recheckRow(r);
  protected readonly removeRow = (p: { id: string; symbol: string }) => this.feed.removeRow(p);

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
