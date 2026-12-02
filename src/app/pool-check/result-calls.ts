import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { HlmButton } from '@spartan-ng/helm/button';
import { SettingsService } from '../settings.service';
import { JournalService } from '../journal.service';
import { ChecksFeedStore } from '../checks-feed.store';
import { CheckResult } from '../pool-check.service';
import { CALL_LABEL } from '../poolcheck';
import { iconFailed, mins } from './check-format';

/** The calls: Quick (20 min) and Hold (1-4 h) with their gain, first reason and pool link, and the score line; or the single call of an older result. */
@Component({
  selector: 'app-result-calls',
  templateUrl: './result-calls.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DecimalPipe, HlmButton],
  host: { class: 'contents' },
})
export class ResultCalls {
  protected readonly settings = inject(SettingsService);
  protected readonly journal = inject(JournalService);
  private readonly feed = inject(ChecksFeedStore);
  readonly result = input.required<CheckResult>();
  protected readonly callLabel = CALL_LABEL;
  protected readonly mins = mins;
  protected readonly iconFailed = iconFailed;
  protected checkLink(pool: string, calls: (string | undefined)[]) {
    return this.feed.checkLink(pool, calls);
  }
}
