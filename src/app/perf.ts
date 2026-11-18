import { Injectable } from '@angular/core';

/**
 * Freeze recorder: what blocks the page and what you were doing then, so UI work goes where the time
 * really goes. Records long tasks (the page blocked for 100 ms or more), slow clicks and key presses
 * (press to screen update), and the app's own heavy steps, each with its context. Rows go to
 * data/perf.jsonl every 30 s: milliseconds, step names and short control labels only.
 */

export interface PerfRow {
  id: string;
  t: number;
  kind: 'long' | 'input' | 'step';
  ms: number;
  /** For an input: click, keydown…; for a step: its name. */
  what?: string;
  /** What was going on: steps running, focus just regained, a recent click or scroll. */
  ctx?: string;
  hidden?: boolean;
}

/** Long tasks shorter than this aren't kept. */
export const LONG_MS = 100;
/** Steps shorter than this aren't kept. */
export const STEP_MS = 16;

/** A control's label for the log: its aria-label, title or text, short, with anything address-like taken out. */
export function labelOf(el: Element | null): string {
  if (!el) return '';
  const c = el.closest('button, a, input, select, [role=tab], li, summary') ?? el;
  const raw = c.getAttribute('aria-label') || c.textContent || c.getAttribute('title') || c.tagName.toLowerCase();
  return raw.replace(/[1-9A-HJ-NP-Za-km-z]{32,44}/g, '…').replace(/\s+/g, ' ').trim().slice(0, 40);
}

/** What was going on at `t`: steps overlapping it, focus regained, the last click or scroll. */
export function contextAt(t: number, end: number, s: { steps: { name: string; start: number; end: number }[]; focusAt: number; click?: { at: number; label: string }; scrollAt: number }): string {
  const parts: string[] = [];
  const steps = [...new Set(s.steps.filter((x) => x.start < end && x.end > t).map((x) => x.name))];
  if (steps.length) parts.push(`during ${steps.join(', ')}`);
  if (t - s.focusAt >= 0 && t - s.focusAt < 3000) parts.push(`${Math.round(t - s.focusAt)} ms after focus`);
  if (s.click && t - s.click.at >= 0 && t - s.click.at < 1000) parts.push(`after click "${s.click.label}"`);
  if (t - s.scrollAt >= 0 && t - s.scrollAt < 500) parts.push('while scrolling');
  return parts.join(' · ');
}

@Injectable({ providedIn: 'root' })
export class PerfService {
  private readonly rows: PerfRow[] = [];
  private readonly steps: { name: string; start: number; end: number }[] = [];
  private focusAt = -1e9;
  private scrollAt = -1e9;
  private click?: { at: number; label: string };
  private seq = 0;

  constructor() {
    if (typeof PerformanceObserver === 'undefined' || typeof document === 'undefined') return;
    const now = () => performance.now();
    document.addEventListener('visibilitychange', () => !document.hidden && (this.focusAt = now()));
    window.addEventListener('focus', () => (this.focusAt = now()));
    document.addEventListener('scroll', () => (this.scrollAt = now()), { capture: true, passive: true });
    document.addEventListener('pointerdown', (e) => (this.click = { at: now(), label: labelOf(e.target as Element) }), { capture: true, passive: true });
    try {
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) if (e.duration >= LONG_MS) this.push('long', e.duration, e.startTime, undefined, contextAt(e.startTime, e.startTime + e.duration, this.state()));
      }).observe({ type: 'longtask', buffered: true });
    } catch {}
    try {
      new PerformanceObserver((list) => {
        for (const e of list.getEntries() as (PerformanceEventTiming & { interactionId?: number })[]) {
          if (!e.interactionId || e.duration < LONG_MS) continue;
          this.push('input', e.duration, e.startTime, `${e.name} "${labelOf(e.target as Element | null)}"`, contextAt(e.startTime, e.startTime + e.duration, this.state()));
        }
      }).observe({ type: 'event', buffered: true, durationThreshold: LONG_MS } as PerformanceObserverInit);
    } catch {}
    setInterval(() => void this.flush(), 30_000);
  }

  /** Times a synchronous step (a computed, a re-assess…) and returns its result. */
  measure<T>(name: string, fn: () => T): T {
    const start = performance.now();
    try {
      return fn();
    } finally {
      this.done(name, start);
    }
  }

  /** Times an async step from now until the promise settles. */
  async measureAsync<T>(name: string, fn: () => Promise<T>): Promise<T> {
    const start = performance.now();
    try {
      return await fn();
    } finally {
      this.done(name, start);
    }
  }

  private done(name: string, start: number): void {
    const end = performance.now();
    this.steps.push({ name, start, end });
    if (this.steps.length > 200) this.steps.splice(0, this.steps.length - 200);
    if (end - start >= STEP_MS) this.push('step', end - start, start, name, contextAt(start, end, this.state()));
  }

  private state() {
    return { steps: this.steps, focusAt: this.focusAt, click: this.click, scrollAt: this.scrollAt };
  }

  private push(kind: PerfRow['kind'], ms: number, start: number, what?: string, ctx?: string): void {
    const t = Math.round(performance.timeOrigin + start);
    this.rows.push({ id: `${t}:${kind}:${++this.seq}`, t, kind, ms: Math.round(ms), what, ctx: ctx || undefined, hidden: document.hidden || undefined });
    if (this.rows.length > 500) this.rows.splice(0, this.rows.length - 500);
  }

  private async flush(): Promise<void> {
    if (!this.rows.length) return;
    const batch = this.rows.splice(0);
    try {
      const res = await fetch('/api/journal/perf', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(batch) });
      if (!res.ok) this.rows.unshift(...batch.slice(-200));
    } catch {
      this.rows.unshift(...batch.slice(-200));
    }
  }
}
