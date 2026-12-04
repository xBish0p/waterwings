import { ChangeDetectionStrategy, Component, OnInit, inject } from '@angular/core';
import { DatePipe } from '@angular/common';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmCardImports } from '@spartan-ng/helm/card';
import { HlmTableImports } from '@spartan-ng/helm/table';
import { DailyRateService, RateGroup } from '../daily-rate.service';
import { sol } from '../format';

/** Track record → "Your rate": net SOL per day and per SOL-day in pools, from closed positions (fee-inclusive). */
@Component({
  selector: 'app-daily-rate-record',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatePipe, HlmButton, HlmCardImports, HlmTableImports],
  host: { class: 'contents' },
  templateUrl: './daily-rate-record.html',
})
export class DailyRateRecord implements OnInit {
  protected readonly svc = inject(DailyRateService);
  protected readonly sol = sol;
  protected readonly windows = [7, 30] as const;

  ngOnInit(): void {
    void this.svc.load();
  }

  protected pctText(g: RateGroup): string {
    return g.pctPerDay === undefined ? '–' : `${g.pctPerDay > 0 ? '+' : ''}${g.pctPerDay.toFixed(2)}%`;
  }
}
