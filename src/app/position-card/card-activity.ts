import { ChangeDetectionStrategy, Component, DestroyRef, effect, inject, input, signal, untracked } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { HlmButton } from '@spartan-ng/helm/button';

/** One thing that happened to a position (server/activity.mjs). */
export interface ActivityEvent {
  t: number;
  kind: 'alert' | 'verdict' | 'live' | 'seen';
  level?: string;
  text: string;
  pnlPct?: number;
}

/** The colour an event reads in: red for Close, amber for Watch-level, green for Hold/Stay, else muted. */
export function activityTone(e: ActivityEvent): 'close' | 'watch' | 'hold' | 'muted' {
  const l = (e.level ?? '').toLowerCase();
  if (l === 'close') return 'close';
  if (l === 'watch' || l === 'close-soon' || l === 'close soon' || l === 'fading') return 'watch';
  if (l === 'hold' || l === 'stay' || l === 'returning') return 'hold';
  return 'muted';
}

/** HH:MM today, else "15 Nov HH:MM". */
export function activityTime(t: number, now = Date.now()): string {
  const d = new Date(t);
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  return new Date(now).toDateString() === d.toDateString() ? hm : `${d.getDate()} ${d.toLocaleString('en', { month: 'short' })} ${hm}`;
}

/**
 * The card's Activity list (opened card only): everything that happened to this position since it
 * opened, newest first, from the logs on this machine. Refreshed each minute while shown.
 */
@Component({
  selector: 'app-card-activity',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DecimalPipe, HlmButton],
  host: { class: 'flex flex-col gap-1.5' },
  template: `
    <span class="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">Activity</span>
    @if (events() === undefined) {
      <span class="text-xs text-muted-foreground">Reading…</span>
    } @else if (!events()!.length) {
      <span class="text-xs text-muted-foreground">Nothing logged for this position yet.</span>
    } @else {
      <ul class="flex flex-col gap-1 text-xs">
        @for (e of all() ? events()! : events()!.slice(0, 5); track e.t + e.kind + e.text) {
          <li class="flex items-baseline gap-2">
            <span class="w-16 shrink-0 font-mono text-muted-foreground">{{ time(e.t) }}</span>
            <span class="min-w-0 flex-1" [class.text-close]="tone(e) === 'close'" [class.text-watch]="tone(e) === 'watch'" [class.text-hold]="tone(e) === 'hold'" [class.text-muted-foreground]="tone(e) === 'muted'">{{ e.text }}</span>
            @if (e.pnlPct !== undefined) { <span class="shrink-0 font-mono" [class.text-hold]="e.pnlPct > 0" [class.text-close]="e.pnlPct < 0">{{ e.pnlPct >= 0 ? '+' : '' }}{{ e.pnlPct | number: '1.1-1' }}%</span> }
          </li>
        }
      </ul>
      @if (events()!.length > 5) {
        <button hlmBtn variant="ghost" size="sm" type="button" class="self-start" (click)="all.set(!all())">{{ all() ? 'Show the last 5' : 'Show all ' + events()!.length }}</button>
      }
    }
  `,
})
export class CardActivity {
  readonly pool = input.required<string>();
  readonly card = input<string | undefined>(undefined);
  /** When the position (or run) opened; earlier events belong to other positions in the pool. */
  readonly since = input<number | undefined>(undefined);
  protected readonly events = signal<ActivityEvent[] | undefined>(undefined);
  protected readonly all = signal(false);
  protected readonly time = (t: number) => activityTime(t);
  protected readonly tone = activityTone;

  constructor() {
    effect(() => {
      const q = { pool: this.pool(), card: this.card() ?? '', since: this.since() ?? 0 };
      untracked(() => void this.load(q));
    });
    const timer = setInterval(() => void this.load({ pool: this.pool(), card: this.card() ?? '', since: this.since() ?? 0 }), 60_000);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }

  private async load(q: { pool: string; card: string; since: number }): Promise<void> {
    try {
      const res = await fetch(`/api/journal/activity?pool=${encodeURIComponent(q.pool)}&card=${encodeURIComponent(q.card)}&since=${q.since}`);
      this.events.set(res.ok ? await res.json() : []);
    } catch {
      this.events.set([]);
    }
  }
}
