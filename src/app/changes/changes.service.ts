import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { UiPrefsStore } from '../ui-prefs.store';

/** A branch Claude finished, waiting for Corey (server/changes.mjs). */
export interface Change {
  branch: string;
  title: string;
  summary: string;
  /** What you should see once it's merged (the desired outcome). */
  outcome?: string;
  /** The code review before it reached the panel (.claude/agents/change-reviewer.md). */
  review?: {
    verdict: 'pass' | 'fix first';
    acceptance?: 'met' | 'partly' | 'not met';
    acceptanceNote?: string;
    bugs?: { where: string; what: string; severity?: string }[];
    health?: { lintErrors?: number; newWarnings?: number; notes?: string[] };
    fixed?: string[];
  };
  tests?: { app?: number; server?: number; failed?: number; at?: number };
  shots: number;
  commits: number;
  behind: number;
  canMerge: boolean;
  stat: string;
  files: string[];
  at: number;
}

const API = '/api/journal/changes';
const SEEN_KEY = 'lp-close-advisor-changes-seen';
const NOTIFIED_KEY = 'lp-close-advisor-changes-notified';
/** How often the list is read again (each read runs a few git commands per branch on the journal server). */
export const POLL_MS = 30_000;

/** A change's version: a new commit on its branch makes it new again. */
export const changeKey = (c: Pick<Change, 'branch' | 'at'>) => `${c.branch}@${c.at}`;

/** The changes you haven't opened the Changes tab on since they arrived or last changed. */
export function unreadOf(list: Change[], seen: ReadonlySet<string>): Change[] {
  return list.filter((c) => !seen.has(changeKey(c)));
}

/** Keys kept for changes still waiting only (merged or discarded ones drop out). */
export function keepCurrent(keys: Iterable<string>, list: Change[]): string[] {
  const now = new Set(list.map(changeKey));
  return [...keys].filter((k) => now.has(k));
}

function readKeys(key: string): Set<string> {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? '[]');
    return new Set(Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []);
  } catch {
    return new Set();
  }
}

function writeKeys(key: string, keys: string[]): void {
  try {
    localStorage.setItem(key, JSON.stringify(keys));
  } catch {
    // Storage unavailable: remembered for this session only.
  }
}
/** The header the journal server wants before it merges or discards (only this app sends it). */
const APP = { 'content-type': 'application/json', 'x-waterwings': '1' };

/**
 * Changes waiting: read from the local journal server every 30 s; merge or discard on Corey's click.
 * Tracks which ones you haven't looked at (unread until the Changes tab is open) and gives a desktop
 * notification once per new change or new version of one.
 */
@Injectable({ providedIn: 'root' })
export class ChangesService {
  private readonly uiPrefs = inject(UiPrefsStore);
  readonly list = signal<Change[]>([]);
  /** Changes (by version) you've had the Changes tab open on. */
  private readonly seen = signal<ReadonlySet<string>>(readKeys(SEEN_KEY));
  readonly unread = computed(() => unreadOf(this.list(), this.seen()));
  /** Versions already notified, so a reload doesn't notify again. */
  private notified = readKeys(NOTIFIED_KEY);
  /** Whether the page is in front (a change arriving on an open but hidden Changes tab stays unread). */
  private readonly visible = signal(document.visibilityState === 'visible');
  /** Opening the Changes tab (or a change arriving while it's open and in front) marks everything seen. */
  private readonly markSeen = effect(() => {
    if (this.uiPrefs.tab() !== 'changes' || !this.visible() || !this.unread().length) return;
    untracked(() => {
      const keys = this.list().map(changeKey);
      this.seen.set(new Set(keys));
      writeKeys(SEEN_KEY, keys);
    });
  });
  /** False when the journal server doesn't know the endpoint (an older one: restart npm start). */
  readonly available = signal(true);
  readonly busy = signal('');
  readonly message = signal<{ tone: 'ok' | 'error'; text: string } | undefined>(undefined);

  constructor() {
    document.addEventListener('visibilitychange', () => this.visible.set(document.visibilityState === 'visible'));
    void this.refresh();
    setInterval(() => void this.refresh(), POLL_MS);
  }

  async refresh(): Promise<void> {
    try {
      const res = await fetch(API);
      this.available.set(res.ok);
      if (res.ok) {
        this.list.set(await res.json());
        this.notifyNew();
      }
    } catch {
      this.available.set(false);
    }
  }

  /** A desktop notification for each unread change not yet notified (not while you're looking at the tab). */
  private notifyNew(): void {
    // A branch whose note isn't written yet (title is the branch name) waits for the note before notifying.
    const fresh = this.unread().filter((c) => !this.notified.has(changeKey(c)) && c.title !== c.branch);
    if (fresh.length) {
      const looking = this.uiPrefs.tab() === 'changes' && document.visibilityState === 'visible';
      if (!looking && 'Notification' in window && Notification.permission === 'granted') {
        const title = fresh.length === 1 ? `Change ready: ${fresh[0].title}` : `${fresh.length} changes ready to look over`;
        const body = fresh.length === 1 ? fresh[0].outcome || fresh[0].summary : fresh.map((c) => c.title).join('\n');
        let n: Notification | undefined;
        try {
          n = this.notification(title, { body: body.slice(0, 240), tag: 'lp-changes' });
        } catch {
          // Some browsers (e.g. Android Chrome) can't construct one: the tab's count still shows it.
        }
        if (n)
          n.onclick = () => {
            window.focus();
            this.uiPrefs.setTab('changes');
            n.close();
          };
      }
      fresh.forEach((c) => this.notified.add(changeKey(c)));
    }
    this.notified = new Set(keepCurrent(this.notified, this.list()));
    writeKeys(NOTIFIED_KEY, [...this.notified]);
  }

  /** A browser notification (a seam for the spec). */
  protected notification(title: string, options: NotificationOptions): Notification | undefined {
    return new Notification(title, options);
  }

  diffUrl = (c: Change) => `${API}/diff?branch=${encodeURIComponent(c.branch)}`;
  shotUrl = (c: Change, i: number) => `${API}/shot?branch=${encodeURIComponent(c.branch)}&i=${i}`;

  async diff(c: Change): Promise<string> {
    const res = await fetch(this.diffUrl(c));
    return res.ok ? res.text() : `Couldn't read the diff (${res.status}).`;
  }

  async merge(c: Change): Promise<boolean> {
    return this.act('merge', c, `Merged "${c.title}". The app reloads with it in a moment.`);
  }

  async discard(c: Change): Promise<boolean> {
    return this.act('discard', c, `Discarded "${c.title}".`);
  }

  private async act(what: 'merge' | 'discard', c: Change, done: string): Promise<boolean> {
    this.busy.set(c.branch);
    this.message.set(undefined);
    try {
      const res = await fetch(`${API}/${what}`, { method: 'POST', headers: APP, body: JSON.stringify({ branch: c.branch }) });
      const r = await res.json().catch(() => ({}));
      if (!res.ok) {
        this.message.set({ tone: 'error', text: r.error ?? `${what} failed (${res.status}).` });
        return false;
      }
      this.message.set({ tone: 'ok', text: done });
      await this.refresh();
      return true;
    } catch (e) {
      this.message.set({ tone: 'error', text: String((e as Error)?.message ?? e) });
      return false;
    } finally {
      this.busy.set('');
    }
  }
}
