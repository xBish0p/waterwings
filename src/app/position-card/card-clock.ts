import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, input, signal } from '@angular/core';

/** One shared one-second tick for every card clock: started with the first clock, stopped with the last. */
const tick = signal(Date.now());
let clocks = 0;
let timer: ReturnType<typeof setInterval> | undefined;

/** A position's age: m:ss under an hour (12:41), then 1h 07m, then 19h 46m. */
export function clockText(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 3600) return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  const m = Math.floor(s / 60);
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
}

/** Green while young, amber in the last 10 minutes before your time stop (half of a stop under 20 minutes), red past it (no time stop: neutral). */
export function clockTone(ms: number, stopHours: number): 'young' | 'near' | 'past' | 'none' {
  if (!(stopHours > 0)) return 'none';
  const stop = stopHours * 3_600_000;
  return ms >= stop ? 'past' : ms >= stop - Math.min(10 * 60_000, stop / 2) ? 'near' : 'young';
}

/**
 * When a card's clock starts, and whether that's still a stand-in. A HawkFi run (or a position Meteora
 * can't price) counts from its traced run start; until that's traced the clock counts from the open
 * position's own open time, marked as a lower bound (an earlier rebalance in the run would make it older).
 */
export function cardSince(h: { wallet: { hawkfi?: boolean }; pnlReliable: boolean; runStart?: number; openedAt?: number }): { since: number; provisional: boolean } | undefined {
  const runCard = !!h.wallet.hawkfi || !h.pnlReliable;
  const since = h.runStart ?? h.openedAt;
  return since ? { since, provisional: runCard && h.runStart === undefined } : undefined;
}

/** "30m", "2h", "1h 30m" for a time stop in hours. */
export function stopText(hours: number): string {
  const m = Math.round(hours * 60);
  return m < 60 ? `${m}m` : m % 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m / 60}h`;
}

/**
 * The open position's age, ticking every second: how long this position (a HawkFi run counts from its
 * start; rebalances don't reset it) has been open, coloured against your time stop (Settings → Exit).
 * Only this clock redraws each second, not the card.
 */
@Component({
  selector: 'app-card-clock',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'inline-flex items-center gap-1.5 font-mono leading-none font-semibold tabular-nums', '[class.text-[18px]]': "size() === 'lg'", '[class.text-sm]': "size() === 'sm'", '[class.text-hold]': "tone() === 'young'", '[class.text-watch]': "tone() === 'near'", '[class.text-close]': "tone() === 'past'", '[class.text-muted-foreground]': "tone() === 'none'", '[attr.title]': 'title()', role: 'timer', '[attr.aria-label]': "'Open for ' + text()" },
  template: `<span class="size-1.5 rounded-full bg-current motion-safe:animate-pulse" aria-hidden="true"></span>@if (provisional()) {<span aria-hidden="true">≥</span>}{{ text() }}`,
})
export class CardClock {
  /** When the position (or HawkFi run) opened, epoch ms. */
  readonly since = input.required<number>();
  /** Your time stop, hours (0 = off). */
  readonly stopHours = input(0);
  /** Counting from the open position while a HawkFi run's start is still being traced: shown as "≥". */
  readonly provisional = input(false);
  /** 'sm' on the card's sub line (14 px), 'lg' on its own (18 px). */
  readonly size = input<'sm' | 'lg'>('lg');

  protected readonly elapsed = computed(() => tick() - this.since());
  protected readonly text = computed(() => clockText(this.elapsed()));
  protected readonly tone = computed(() => clockTone(this.elapsed(), this.stopHours()));
  protected readonly title = computed(() => {
    const stop = stopText(this.stopHours());
    const t = this.tone();
    const note = this.provisional() ? " At least this long: the run's start is still being traced, so this counts from the open position." : '';
    return (t === 'past' ? `Open ${this.text()}: past your ${stop} time stop` : t === 'near' ? `Open ${this.text()}: your ${stop} time stop is under 10 minutes away` : t === 'young' ? `Open ${this.text()} (your time stop: ${stop})` : `Open ${this.text()}`) + note;
  });

  constructor() {
    if (clocks++ === 0) timer = setInterval(() => tick.set(Date.now()), 1000);
    tick.set(Date.now());
    inject(DestroyRef).onDestroy(() => {
      if (--clocks === 0 && timer) {
        clearInterval(timer);
        timer = undefined;
      }
    });
  }
}
