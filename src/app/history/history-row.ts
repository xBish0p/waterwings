import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { DatePipe } from '@angular/common';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HistoryRow, HistoryStore, maskAddresses } from '../history.store';
import { UiPrefsStore } from '../ui-prefs.store';
import { CheckActions } from '../check-actions.service';
import { CALL_LABEL, EntryCall } from '../poolcheck';

const SOURCE_ICON: Record<string, string> = { ting: '🔥', call: '📣', smartlp: '🧠', you: '🔍', position: '🔔' };
const SOURCE_NAME: Record<string, string> = { ting: 'Ting alert', call: 'LP Army call', smartlp: 'Smart LP alert', you: 'Your check', position: 'Your position' };
const STARTED_BY: Record<string, string> = { ting: 'a Ting alert', call: 'an LP Army call', smartlp: 'a Smart LP alert' };

/** One History row: time, source, token and its headline; opens in place to the full record. */
@Component({
  selector: 'li[app-history-row]',
  templateUrl: './history-row.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatePipe, HlmButtonImports],
  host: { class: 'flex flex-col border-b last:border-b-0' },
})
export class HistoryRowItem {
  readonly row = input.required<HistoryRow>();
  private readonly store = inject(HistoryStore);
  private readonly actions = inject(CheckActions);
  private readonly privacy = inject(UiPrefsStore).privacy;
  protected readonly callLabel = CALL_LABEL;
  protected readonly isOpen = computed(() => this.store.open().has(this.row().id));
  protected readonly fees = computed(() => {
    const r = this.row();
    return r.type === 'alert' ? r.fields?.['feesSol'] : undefined;
  });
  protected readonly icon = computed(() => SOURCE_ICON[this.row().source] ?? '');
  protected readonly sourceName = computed(() => {
    const r = this.row();
    // A check started by an alert is still a check: say so.
    return r.type === 'check' && r.source !== 'you' ? `Check started by ${STARTED_BY[r.source]}` : SOURCE_NAME[r.source];
  });
  /** Text with addresses masked while privacy mode is on. */
  protected readonly safe = (text: string | undefined) => (this.privacy() ? maskAddresses(text ?? '') : (text ?? ''));

  protected toggle(): void {
    this.store.toggleOpen(this.row().id);
  }
  protected openCheck(): void {
    const r = this.row();
    if (r.type === 'check') this.actions.openCheck({ id: r.id, pool: r.pool, mint: r.mint, plan: r.plan });
  }
  protected tone(c: EntryCall | undefined): string {
    return c === 'Go' ? 'text-hold' : c === 'Caution' ? 'text-watch' : c === 'Skip' ? 'text-close' : '';
  }
  protected net(x: number | null | undefined): string {
    return x == null ? '–' : `${x > 0 ? '+' : x < 0 ? '−' : ''}${Math.abs(x).toFixed(1)}%`;
  }
  protected kindTone(kind: string): string {
    return kind === 'close' ? 'text-close' : kind === 'close-soon' || kind === 'watch' || kind === 'fading' ? 'text-watch' : 'text-hold';
  }
}
