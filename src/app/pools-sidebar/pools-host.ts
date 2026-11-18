import { Signal, WritableSignal } from '@angular/core';
import { RecentRow } from '../check-log';
import { Prediction } from '../learn';
import { Mark } from '../poolcheck';
import { FeedFilter, FoldedAlert, TimelineItem, SourceTally } from '../pools-feed';
import { TingStats } from '../ting-fields';

/** One row of the Pools sidebar: a token's newest check, how many there were, and an earlier Open. */
export type FeedRow = RecentRow & { n: number; openP?: Prediction; skip: boolean; sources?: SourceTally; lastAt?: number };

/** A check as the rows read it. */
type Check = { id: string; pool: string; mint?: string; plan?: unknown };

/**
 * What the Pools sidebar and its rows need from the page: the feed of checks and alerts, the queue,
 * and the check actions. App provides it until these move into a checks store.
 */
export abstract class PoolsHost {
  abstract readonly railFolded: Signal<boolean>;
  abstract setRailFolded(v: boolean): void;
  abstract readonly clock: Signal<number>;
  abstract age(ms: number | undefined): string;
  abstract shortAge(ms: number): string;
  abstract clockTime(t: number): string;

  // The feed: rows, filters, Missed Opens and the queue line.
  abstract readonly recentChecks: Signal<RecentRow[]>;
  abstract readonly feedRows: Signal<FeedRow[]>;
  abstract readonly skippedRows: Signal<FeedRow[]>;
  abstract readonly feedFilter: WritableSignal<FeedFilter>;
  abstract readonly feedFilters: { id: FeedFilter; label: string }[];
  abstract readonly skipsOpen: WritableSignal<boolean>;
  abstract readonly checksAtEnd: WritableSignal<boolean>;
  abstract readonly missedOpens: Signal<{ p: Prediction; ids: string[] }[]>;
  abstract markOpensSeen(ids: string[]): void;
  abstract readonly pendingSummary: Signal<{ running?: string; waiting: number; retrying: number; unchecked: number; firstUnchecked?: number; expired: number; newestExpired?: { id: number; t: number } }>;
  abstract readonly activeChecks: Signal<number>;
  abstract readonly newOpens: Signal<number>;
  abstract readonly userChecks: Signal<number>;
  abstract readonly checkingName: Signal<string>;
  abstract readonly checkingPool: Signal<string>;
  abstract readonly checkBusy: Signal<boolean>;
  abstract readonly queuedRecheck: Signal<number>;
  abstract checkAlertNow(alertId: number): void;
  abstract readonly removedRow: Signal<{ id: string; symbol: string } | null>;
  abstract undoRemoveRow(): void;
  abstract tingState(): string;
  abstract toggleTing(): Promise<void>;
  abstract toggleSmartLp(): Promise<void>;

  // A row: its call, marks, warnings, timeline and actions.
  abstract callText(p: Prediction): { text: string; tone: 'hold' | 'watch' | 'muted' };
  abstract markOf(call: string, id: string, depositSol?: number, atMin?: number): Mark;
  abstract quickMark(p: Prediction): Mark;
  abstract holdMark(p: Prediction): Mark;
  abstract markWord(m: string): string;
  abstract shortCall(c: string): string;
  abstract rowTing(p: Prediction): { stats: TingStats; earlier: boolean } | undefined;
  abstract checkWarnings(p: Prediction): string[];
  abstract recentTip(r: FeedRow): string;
  abstract readonly timelineOpen: Signal<Set<string>>;
  abstract toggleTimeline(id: string): void;
  abstract foldedOf(checkId: string): FoldedAlert[];
  abstract sharedCount(fa: { shared: boolean }[]): number;
  abstract timelineOf(p: Check): TimelineItem[];
  abstract timelineText(items: TimelineItem[]): string;
  abstract checkById(id: string): Prediction | undefined;
  abstract readonly sourceIcon: Record<string, string>;
  abstract readonly sourceName: Record<string, string>;
  abstract openCheck(p: Check): void;
  abstract recheckRow(r: FeedRow): void;
  abstract removeRow(p: { id: string; symbol: string }): void;
}
