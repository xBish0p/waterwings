import { Injectable, inject } from '@angular/core';
import { CheckCard, checkCard } from './check-card';
import { CheckResult } from './pool-check.service';
import { SettingsService } from './settings.service';
import { TrackRecordStore } from './track-record.store';
import { KnownLpsService } from './known-lps/known-lps.service';

/**
 * The Pool check card model (check-card.ts) for a result, with what it needs from the stores: the
 * same call's track record (20-minute replays), this pool's other LPs and the Settings thresholds.
 * Read by the Pool check result and the search box.
 */
@Injectable({ providedIn: 'root' })
export class CheckCardService {
  private readonly settings = inject(SettingsService);
  private readonly track = inject(TrackRecordStore);
  private readonly lps = inject(KnownLpsService);

  card(cr: CheckResult, saved = false): CheckCard {
    const th = this.settings.thresholds();
    const quick = cr.calls?.quick;
    return checkCard({
      a: cr.a,
      quick,
      hold: cr.calls?.hold,
      fallback: cr.v.call,
      fallbackReasons: cr.v.reasons,
      solUsd: cr.solUsd,
      smart: cr.smart,
      lps: this.lps.byPool().get(cr.a.holding.poolAddress),
      saved,
      past: quick ? this.track.horizonAccuracy().quick[quick.call] : undefined,
      tpWindowMin: th.tpWindowMin ?? 20,
      holdMinPProfit: (th.holdMinPProfit ?? 60) / 100,
    });
  }
}
