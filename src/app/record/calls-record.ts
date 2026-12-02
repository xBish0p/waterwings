import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { HlmCardImports } from '@spartan-ng/helm/card';
import { HlmTableImports } from '@spartan-ng/helm/table';
import { JournalService } from '../journal.service';
import { TrackRecordStore } from '../track-record.store';

/** Track record → "How the calls did": Open / Wait / Don't open hit rates per call, and the summary line. */
@Component({
  selector: 'app-calls-record',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DecimalPipe, HlmCardImports, HlmTableImports],
  host: { class: 'contents' },
  templateUrl: './calls-record.html',
})
export class CallsRecord {
  protected readonly journal = inject(JournalService);
  private readonly store = inject(TrackRecordStore);
  protected readonly horizonAccuracy = this.store.horizonAccuracy;
  protected readonly checkAccuracy = this.store.checkAccuracy;
  protected readonly tingAccuracy = this.store.tingAccuracy;
  protected readonly smartAccuracy = this.store.smartAccuracy;
  protected readonly shapeRecord = this.store.shapeRecord;
  protected readonly pct = this.store.pct;
}
