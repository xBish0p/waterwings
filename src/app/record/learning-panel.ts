import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { HlmBadge } from '@spartan-ng/helm/badge';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmCardImports } from '@spartan-ng/helm/card';
import { JournalService } from '../journal.service';
import { TrackRecordStore } from '../track-record.store';

/** Track record → "How it learns": model status, strongest signals, Reset learning and Export journal. */
@Component({
  selector: 'app-learning-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DecimalPipe, HlmBadge, HlmButton, HlmCardImports],
  host: { class: 'contents' },
  templateUrl: './learning-panel.html',
})
export class LearningPanel {
  protected readonly journal = inject(JournalService);
  private readonly store = inject(TrackRecordStore);
  protected readonly minExamples = this.store.minExamples;
  protected readonly topWeights = this.store.topWeights;
  protected readonly confirmReset = this.store.confirmReset;
  protected resetLearning(): Promise<void> {
    return this.store.resetLearning();
  }
  protected exportJournal(): void {
    this.store.exportJournal();
  }
}
