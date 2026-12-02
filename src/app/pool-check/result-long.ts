import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { CheckResult } from '../pool-check.service';
import { CheckCardService } from '../check-card.service';

/** The small "Longer hold 1-4h" strip: the Hold call, the simulation figure and a caveat when they disagree. */
@Component({
  selector: 'app-result-long',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'contents' },
  template: `
    @if (long(); as l) {
      <div class="mx-5 flex flex-wrap items-baseline gap-x-2 gap-y-0.5 rounded-md bg-muted/50 px-3 py-2 text-sm">
        <span class="text-xs uppercase tracking-wider text-muted-foreground" title="Simulation: 2,000 random price futures (recent 1-minute jumpiness, no direction) with volume fading at its recent pace">Longer hold 1-4h</span>
        <span class="font-medium" [class.text-hold]="l.call === 'Go'" [class.text-watch]="l.call === 'Caution'" [class.text-close]="l.call === 'Skip'">{{ l.word }}</span>
        <span class="text-muted-foreground">{{ l.text }}</span>
        @if (l.caveat) { <span class="w-full text-xs text-watch">{{ l.caveat }}</span> }
      </div>
    }
  `,
})
export class ResultLong {
  private readonly cards = inject(CheckCardService);
  readonly result = input.required<CheckResult>();
  protected readonly long = computed(() => this.cards.card(this.result()).long);
}
