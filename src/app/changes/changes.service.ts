import { Injectable, signal } from '@angular/core';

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
/** The header the journal server wants before it merges or discards (only this app sends it). */
const APP = { 'content-type': 'application/json', 'x-waterwings': '1' };

/** Changes waiting: read from the local journal server; merge or discard on Corey's click. */
@Injectable({ providedIn: 'root' })
export class ChangesService {
  readonly list = signal<Change[]>([]);
  /** False when the journal server doesn't know the endpoint (an older one: restart npm start). */
  readonly available = signal(true);
  readonly busy = signal('');
  readonly message = signal<{ tone: 'ok' | 'error'; text: string } | undefined>(undefined);

  constructor() {
    void this.refresh();
    setInterval(() => void this.refresh(), 60_000);
  }

  async refresh(): Promise<void> {
    try {
      const res = await fetch(API);
      this.available.set(res.ok);
      if (res.ok) this.list.set(await res.json());
    } catch {
      this.available.set(false);
    }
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
