import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { HlmCardImports } from '@spartan-ng/helm/card';
import { HlmTableImports } from '@spartan-ng/helm/table';
import { JournalService } from '../journal.service';
import { SettingsService } from '../settings.service';
import { TrackRecordStore } from '../track-record.store';

/** Track record → "Recovery outlook on held positions": share recovered per outlook and horizon. */
@Component({
  selector: 'app-recovery-record',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HlmCardImports, HlmTableImports],
  host: { class: 'contents' },
  templateUrl: './recovery-record.html',
})
export class RecoveryRecord {
  protected readonly journal = inject(JournalService);
  protected readonly settings = inject(SettingsService);
  protected readonly pct = inject(TrackRecordStore).pct;
}
