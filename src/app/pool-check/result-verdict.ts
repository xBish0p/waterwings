import { ChangeDetectionStrategy, Component, computed, inject, input, linkedSignal } from '@angular/core';
import { CheckResult } from '../pool-check.service';
import { CheckCardService } from '../check-card.service';
import { CheckArea, CheckRow, Pull } from '../check-card';

/**
 * The Pool check's call (design E): the 10-30 min call with its confidence, the summary sentence,
 * rug risk and the crash warning (both shown only), the for/against bar, the five checks in a fixed
 * order (click one for its numbers), the confidence basis and what would change the call.
 */
@Component({
  selector: 'app-result-verdict',
  templateUrl: './result-verdict.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'contents' },
})
export class ResultVerdict {
  private readonly cards = inject(CheckCardService);
  readonly result = input.required<CheckResult>();
  /** When a saved copy was made (the check log); unset for the live result. */
  readonly savedAt = input<number>();
  protected readonly card = computed(() => this.cards.card(this.result(), this.savedAt() !== undefined));
  /** "⚠ Rug risk High · 80% of LP unlocked (shown only, not part of the call)". */
  protected readonly rugLine = computed(() => {
    const rg = this.result().rug;
    if (!rg || rg.level === 'Unknown') return '';
    const lp = (rg.unlockedPct ?? 0) >= 1 ? ` · ${Math.round(rg.unlockedPct!)}% of LP unlocked` : '';
    return rg.level === 'Low' ? `Rug risk Low${lp}` : `⚠ Rug risk ${rg.level}${lp} (shown only, not part of the call)`;
  });
  /** Rows opened to their numbers; all closed again when another pool is shown (not when this one's data fills in). */
  private readonly pool = computed(() => this.result().a.holding.poolAddress);
  protected readonly opened = linkedSignal<string, ReadonlySet<CheckArea>>({ source: this.pool, computation: () => new Set() });
  protected readonly mark: Record<Pull, string> = { for: '▲', against: '▼', mixed: '◆', none: '–' };
  protected readonly pullWord: Record<Pull, string> = { for: 'For opening', against: 'Against', mixed: 'Both ways', none: 'No data yet' };
  protected readonly steps = [1, 2, 3, 4, 5];
  protected toggle(r: CheckRow): void {
    this.opened.update((s) => {
      const next = new Set(s);
      if (!next.delete(r.area)) next.add(r.area);
      return next;
    });
  }
  protected dots(r: CheckRow): number[] {
    return Array.from({ length: r.weight }, (_, i) => i);
  }
}
