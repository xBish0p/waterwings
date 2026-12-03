import { Injectable, Provider, inject, ɵTracingService as TracingService, type ɵTracingSnapshot as TracingSnapshot } from '@angular/core';

/**
 * Freeze recorder: what blocks the page and what you were doing then, so UI work goes where the time
 * really goes. Records long tasks (the page blocked for 100 ms or more), slow clicks and key presses
 * (press to screen update), the app's own heavy steps, and slow render passes ("render Positions":
 * Angular's change detection and after-render hooks, named after the tab on screen), each with its
 * context. A long task that no step overlaps says so (`what: 'no step'`). Rows go to data/perf.jsonl
 * every 30 s: milliseconds, step names and short control labels only, plus a memory row a minute (heap MB and
 * how many rows the big stores hold).
 */

export interface PerfRow {
  id: string;
  t: number;
  kind: 'long' | 'input' | 'step' | 'mem';
  ms: number;
  /** For an input: click, keydown…; for a step: its name; for a long task: 'no step' when no step overlapped it. */
  what?: string;
  /** What was going on: steps running, focus just regained, a recent click or scroll. */
  ctx?: string;
  hidden?: boolean;
  /** For a memory sample: the page's JS heap in use and allocated, MB (Chrome only). */
  mb?: number;
  totalMb?: number;
  /** For a memory sample: the minute's highest heap reading, MB. */
  peakMb?: number;
  /** For a memory sample: the minute's biggest drop between two 10 s readings (a garbage collection), from 10 MB, and when. */
  freedMb?: number;
  freedAt?: number;
  /** For a memory sample: how many rows each big in-memory store holds. */
  sizes?: Record<string, number>;
}

/** The heap is read every 10 s; one memory row sums up each minute (6 readings). */
export const MEM_TICK_MS = 10_000;
export const MEM_TICKS_PER_ROW = 6;
/** A drop at least this big between two readings is noted as freed memory. */
export const FREED_MB = 10;

/** The heap Chrome reports (performance.memory), in MB; undefined where it isn't offered. */
export function heapMb(p: { memory?: { usedJSHeapSize: number; totalJSHeapSize: number } } = performance as never): { mb: number; totalMb: number } | undefined {
  const m = p.memory;
  return m ? { mb: Math.round(m.usedJSHeapSize / 1e5) / 10, totalMb: Math.round(m.totalJSHeapSize / 1e5) / 10 } : undefined;
}

/** How much was freed since the previous reading, when it's worth noting. */
export function freedSince(prevMb: number | undefined, mb: number): number | undefined {
  const freed = prevMb === undefined ? 0 : Math.round((prevMb - mb) * 10) / 10;
  return freed >= FREED_MB ? freed : undefined;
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

export interface Step {
  name: string;
  start: number;
  end: number;
}

/** The names of the steps overlapping `t`..`end`, each once, in the order they started. */
export function stepsAt(t: number, end: number, steps: Step[]): string[] {
  return [...new Set(steps.filter((x) => x.start < end && x.end > t).map((x) => x.name))];
}

/** What was going on at `t`: steps overlapping it, focus regained, the last click or scroll. */
export function contextAt(t: number, end: number, s: { steps: Step[]; focusAt: number; click?: { at: number; label: string }; scrollAt: number }): string {
  const parts: string[] = [];
  const steps = stepsAt(t, end, s.steps);
  if (steps.length) parts.push(`during ${steps.join(', ')}`);
  if (t - s.focusAt >= 0 && t - s.focusAt < 3000) parts.push(`${Math.round(t - s.focusAt)} ms after focus`);
  if (s.click && t - s.click.at >= 0 && t - s.click.at < 1000) parts.push(`after click "${s.click.label}"`);
  if (t - s.scrollAt >= 0 && t - s.scrollAt < 500) parts.push('while scrolling');
  return parts.join(' · ');
}

/** The top tabs' names as the log gives them ("render Pool check"). */
export const TAB_NAMES: Record<string, string> = { positions: 'Positions', check: 'Pool check', record: 'Track record', settings: 'Settings', changes: 'Changes' };

/**
 * Angular's tracing action for a render pass: the whole tick, so change detection plus the effects,
 * computeds read by templates and after-render hooks it runs (and in dev builds the second
 * no-changes check, so dev numbers run higher than a production build; compare like with like).
 * The first bootstrap render and a tick asked for during another tick aren't timed.
 */
const CHANGE_DETECTION = 0;

/**
 * Times Angular's render passes. Angular has no public hook around a whole pass, so this is given
 * to it as its tracing service (`ɵTracingService`, see `providePerfRenders`): Angular takes a
 * snapshot whenever something asks for a redraw and runs the next pass through `run`. One object
 * serves every snapshot, so a pass under STEP_MS costs two clock reads and allocates nothing; a
 * slower one is handed to `onSlow`.
 */
export class RenderTimer implements TracingSnapshot {
  constructor(
    private readonly now: () => number,
    private readonly onSlow: (start: number, end: number) => void,
  ) {}

  snapshot(): RenderTimer {
    return this;
  }

  dispose(): void {}

  run<T>(action: number, fn: () => T): T {
    if (action !== CHANGE_DETECTION) return fn();
    const start = this.now();
    try {
      return fn();
    } finally {
      const end = this.now();
      if (end - start >= STEP_MS) {
        // Never let the timer throw into (or replace the result of) Angular's own pass.
        try {
          this.onSlow(start, end);
        } catch {
          // A pass that can't be logged is simply not logged.
        }
      }
    }
  }
}

/** Times render passes into the freeze recorder (app.config.ts). Without it renders go untimed. */
export function providePerfRenders(): Provider {
  return { provide: TracingService, useFactory: () => inject(PerfService).renders };
}

@Injectable({ providedIn: 'root' })
export class PerfService {
  private readonly rows: PerfRow[] = [];
  private readonly steps: Step[] = [];
  private focusAt = -1e9;
  private scrollAt = -1e9;
  private click?: { at: number; label: string };
  private seq = 0;
  /** Big in-memory stores, counted in each memory sample (see `size`). */
  private readonly sizers = new Map<string, () => number>();
  /** The current minute's readings: the last one, the highest, and the biggest drop between two. */
  private mem: { lastMb?: number; peakMb: number; freedMb?: number; freedAt?: number; ticks: number } = { peakMb: 0, ticks: 0 };

  /** What the page shows, for naming render steps; AppStartup sets it to the open tab's name. */
  renderLabel: () => string = () => 'app';
  /** Angular's render passes, timed (see `providePerfRenders`); slow ones become `render <label>` steps. */
  readonly renders = new RenderTimer(
    () => performance.now(),
    (start, end) => this.record(`render ${this.renderLabel()}`, start, end),
  );

  constructor() {
    if (typeof PerformanceObserver === 'undefined' || typeof document === 'undefined') return;
    const now = () => performance.now();
    document.addEventListener('visibilitychange', () => !document.hidden && (this.focusAt = now()));
    window.addEventListener('focus', () => (this.focusAt = now()));
    document.addEventListener('scroll', () => (this.scrollAt = now()), { capture: true, passive: true });
    document.addEventListener('pointerdown', (e) => (this.click = { at: now(), label: labelOf(e.target as Element) }), { capture: true, passive: true });
    try {
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) {
          if (e.duration < LONG_MS) continue;
          const end = e.startTime + e.duration;
          this.push('long', e.duration, e.startTime, stepsAt(e.startTime, end, this.steps).length ? undefined : 'no step', contextAt(e.startTime, end, this.state()));
        }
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
    setInterval(() => this.memTick(), MEM_TICK_MS);
  }

  /** Counts a store's rows in each memory sample, e.g. size('predictions', () => list().length). */
  size(name: string, count: () => number): void {
    this.sizers.set(name, count);
  }

  /** One heap reading (every 10 s); every 6th adds a memory row for the minute: heap in use and allocated,
   *  the minute's peak, its biggest drop between readings (and when), and the stores' sizes. */
  memTick(heap = heapMb(), t = Date.now()): void {
    if (!heap) return;
    const m = this.mem;
    const freed = freedSince(m.lastMb, heap.mb);
    if (freed !== undefined && freed > (m.freedMb ?? 0)) Object.assign(m, { freedMb: freed, freedAt: t });
    m.lastMb = heap.mb;
    m.peakMb = Math.max(m.peakMb, heap.mb);
    if (++m.ticks < MEM_TICKS_PER_ROW) return;
    const sizes: Record<string, number> = {};
    for (const [name, count] of this.sizers) {
      try {
        sizes[name] = count();
      } catch {
        // A store that can't be counted is left out.
      }
    }
    this.rows.push({ id: `${t}:mem:${++this.seq}`, t, kind: 'mem', ms: 0, what: 'heap', ...heap, peakMb: m.peakMb, freedMb: m.freedMb, freedAt: m.freedAt, sizes, hidden: document.hidden || undefined });
    this.mem = { lastMb: heap.mb, peakMb: 0, ticks: 0 };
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
    this.record(name, start, performance.now());
  }

  private record(name: string, start: number, end: number): void {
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
