import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { HlmCardImports } from '@spartan-ng/helm/card';
import { JournalService } from '../journal.service';
import { CallsRecord } from './calls-record';
import { RecoveryRecord } from './recovery-record';
import { LearningPanel } from './learning-panel';
import { DailyRateRecord } from './daily-rate-record';

/**
 * Track record tab: your own rate from closed positions, how the calls did, the recovery outlook on held positions and how it learns, or a
 * note when the journal is unavailable. State comes from TrackRecordStore and JournalService.
 */
@Component({
  selector: 'app-record-tab',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HlmCardImports, DailyRateRecord, CallsRecord, RecoveryRecord, LearningPanel],
  host: { class: 'contents' },
  template: `
    @if (journal.where() === 'unavailable') {
      <section hlmCard class="py-4"><p class="px-4 text-sm text-muted-foreground">Journal unavailable. Start the app with <code>npm start</code> to run the journal server.</p></section>
    } @else {
      <app-daily-rate-record />
      <app-calls-record />
      <app-recovery-record />
      <app-learning-panel />
    }
  `,
})
export class RecordTab {
  protected readonly journal = inject(JournalService);
}
