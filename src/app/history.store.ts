import { Injectable, computed, signal } from '@angular/core';
import { EntryCall } from './poolcheck';

/** Where a row came from: an alert source, a check you ran, or an alert on your own position. */
export type HistorySource = 'ting' | 'call' | 'smartlp' | 'you' | 'position';
export type Mark = '✓' | '✗' | '~';

interface MarkAt {
  netPct?: number;
  priceOnly?: boolean;
}

/** One row of history (server/history.mjs). */
export type HistoryRow =
  | { type: 'alert'; id: string; t: number; source: 'ting' | 'call' | 'smartlp'; name: string; text: string; fields?: Record<string, number | string>; smart?: { binStep?: number; feePct?: number; side?: string; walletCount?: number } }
  | {
      type: 'check';
      id: string;
      t: number;
      source: HistorySource;
      name: string;
      pool: string;
      mint?: string;
      quick?: EntryCall;
      hold?: EntryCall;
      label?: string;
      score?: number;
      reasons: string[];
      plan?: { depositSol?: number; bins?: number; shape?: string; binStep?: number; tpPct?: number; slPct?: number };
      marks: { m30?: MarkAt; h4?: MarkAt; h24?: MarkAt };
      quickMark: Mark;
      holdMark: Mark;
    }
  | { type: 'position'; id: string; t: number; source: 'position'; kind: string; from?: string; name: string; body: string; pool?: string };

export interface HistorySummary {
  alerts: number;
  checks: number;
  fromAlerts: number;
  quickOpens: number;
  quickJudged: number;
  quickRight: number;
  holdOpens: number;
  holdJudged: number;
  holdRight: number;
  holdMedianNetPct?: number;
  holdMedianOf: number;
  /** Checks with a price-only result somewhere (fees left out): shown, not judged. */
  priceOnly: number;
  position: number;
}

/** Rows per page (server/history.mjs). */
export const PAGE = 100;

export type HistoryRange = 'today' | '3d' | '7d' | '30d' | 'all';
export const HISTORY_RANGES: { id: HistoryRange; label: string; days?: number }[] = [
  { id: 'today', label: 'Today' },
  { id: '3d', label: '3d', days: 3 },
  { id: '7d', label: '7d', days: 7 },
  { id: '30d', label: '30d', days: 30 },
  { id: 'all', label: 'All' },
];
export const HISTORY_SOURCES: { id: HistorySource; label: string }[] = [
  { id: 'ting', label: 'Ting' },
  { id: 'call', label: 'LP Army' },
  { id: 'smartlp', label: 'Smart LP' },
  { id: 'you', label: 'Your checks' },
  { id: 'position', label: 'Your positions' },
];

export interface HistoryFilter {
  range: HistoryRange;
  sources: HistorySource[];
  call?: EntryCall;
  outcome?: 'right' | 'wrong' | 'pending';
  q: string;
}

/** Start of the range (ms): today from local midnight, else so many days back; 0 for all. */
export function rangeFrom(range: HistoryRange, now = Date.now()): number {
  if (range === 'all') return 0;
  if (range === 'today') {
    const d = new Date(now);
    d.setHours(0, 0, 0, 0);
    return d.getTime();
  }
  return now - HISTORY_RANGES.find((r) => r.id === range)!.days! * 86_400_000;
}

/** The query string for a filter and page. */
export function historyQuery(f: HistoryFilter, before?: string, now = Date.now(), from = rangeFrom(f.range, now)): string {
  const p = new URLSearchParams();
  if (from) p.set('from', String(from));
  if (f.sources.length) p.set('sources', f.sources.join(','));
  if (f.call) p.set('call', f.call);
  if (f.outcome) p.set('outcome', f.outcome);
  if (f.q.trim()) p.set('q', f.q.trim());
  if (before) p.set('before', before);
  return p.toString();
}

/** Base58 strings the length of a Solana address, for masking in privacy mode. */
const ADDRESS_RE = /\b[1-9A-HJ-NP-Za-km-z]{32,44}\b/g;
export const maskAddresses = (text: string) => text.replace(ADDRESS_RE, '••••');

/**
 * The History view (Pool check tab): one page at a time from the journal server, filtered there, with
 * "Load more" for the next page. Only the newest request's answer is kept. Nothing is fetched until the
 * view is first shown.
 */
@Injectable({ providedIn: 'root' })
export class HistoryStore {
  /** The Pool check tab shows History instead of the check (opening a check switches back). */
  readonly showing = signal(false);
  readonly filter = signal<HistoryFilter>({ range: '7d', sources: [], q: '' });
  readonly rows = signal<HistoryRow[]>([]);
  readonly total = signal(0);
  readonly more = signal(false);
  readonly summary = signal<HistorySummary | undefined>(undefined);
  readonly loading = signal(false);
  readonly error = signal('');
  readonly loaded = signal(false);
  /** Rows opened to their full record. */
  readonly open = signal<ReadonlySet<string>>(new Set());
  readonly filtered = computed(() => {
    const f = this.filter();
    return f.range !== 'all' || !!f.sources.length || !!f.call || !!f.outcome || !!f.q.trim();
  });

  private seq = 0;
  /** The range start the shown pages were read with: Load more keeps it, so pages don't shift. */
  private pageFrom = 0;

  /** Showing History reads the first page afresh (alerts, checks and marks keep coming). */
  show(on: boolean): void {
    this.showing.set(on);
    if (on) void this.load();
  }

  /** The timed refresh while History is shown: the first page again, unless more pages are open. */
  refresh(): void {
    if (this.showing() && !this.loading() && this.rows().length <= PAGE) void this.load();
  }

  setFilter(patch: Partial<HistoryFilter>): void {
    this.filter.update((f) => ({ ...f, ...patch }));
    void this.load();
  }

  toggleSource(s: HistorySource): void {
    const now = this.filter().sources;
    this.setFilter({ sources: now.includes(s) ? now.filter((x) => x !== s) : [...now, s] });
  }

  toggleOpen(id: string): void {
    this.open.update((o) => {
      const n = new Set(o);
      if (!n.delete(id)) n.add(id);
      return n;
    });
  }

  /** The first page for the current filter (`more` adds the next one). */
  async load(more = false): Promise<void> {
    const mine = ++this.seq;
    const before = more ? this.rows().at(-1)?.id : undefined;
    if (!more) this.pageFrom = rangeFrom(this.filter().range);
    this.loading.set(true);
    try {
      const res = await fetch(`/api/journal/history?${historyQuery(this.filter(), before, undefined, this.pageFrom)}`);
      if (!res.ok) throw new Error(`the journal server answered ${res.status} (restart npm start if it's older)`);
      const body = (await res.json()) as { rows: HistoryRow[]; total: number; more: boolean; summary: HistorySummary };
      if (mine !== this.seq) return;
      this.rows.set(more ? [...this.rows(), ...body.rows] : body.rows);
      this.total.set(body.total);
      this.more.set(body.more);
      this.summary.set(body.summary);
      this.error.set('');
      this.loaded.set(true);
    } catch (e) {
      if (mine === this.seq) this.error.set(String((e as Error)?.message ?? e));
    } finally {
      if (mine === this.seq) this.loading.set(false);
    }
  }
}
