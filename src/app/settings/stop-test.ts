import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { HlmTableImports } from '@spartan-ng/helm/table';
import { stopTest } from '../personal';
import { PersonalService } from '../personal.service';
import { SettingsService } from '../settings.service';

/** Settings → Wallets: stops replayed on your closed holdings, to tune "Your stop" (Settings → Exit) as history grows. */
@Component({
  selector: 'app-stop-test',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DecimalPipe, HlmTableImports],
  host: { class: 'contents' },
  templateUrl: './stop-test.html',
})
export class StopTest {
  protected readonly settings = inject(SettingsService);
  private readonly personal = inject(PersonalService);

  protected readonly stopRows = computed(() => {
    const hs = this.personal.all().holdings;
    return hs.length ? { holdings: hs.length, rows: stopTest(hs, [3, 5, 8, 10, 15]) } : undefined;
  });
}
