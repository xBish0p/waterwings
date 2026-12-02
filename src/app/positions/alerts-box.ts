import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmBadge } from '@spartan-ng/helm/badge';
import { HlmCardImports } from '@spartan-ng/helm/card';
import { AlertsStore } from '../alerts.store';
import { PositionsStore } from '../positions.store';

/** The alerts box: newest first, three rows then it scrolls, repeats folded under ×N, Close alarms acknowledged here. */
@Component({
  selector: 'app-alerts-box',
  templateUrl: './alerts-box.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HlmButton, HlmBadge, HlmCardImports],
  host: { class: 'contents' },
})
export class AlertsBox {
  private readonly store = inject(AlertsStore);
  private readonly positions = inject(PositionsStore);

  // The store's parts, under the names the template has always used.
  protected readonly alerts = this.store.alerts;
  protected readonly alertsOpen = this.store.alertsOpen;
  protected readonly alertsAtEnd = this.store.alertsAtEnd;
  protected readonly sortedAlerts = this.store.sortedAlerts;
  protected readonly alertsCollapsed = this.store.alertsCollapsed;
  protected readonly alertLabel = this.store.alertLabel.bind(this.store);
  protected readonly alertTone = this.store.alertTone.bind(this.store);
  protected readonly toggleAlertHistory = this.store.toggleAlertHistory.bind(this.store);
  protected readonly onAlertsScroll = this.store.onAlertsScroll.bind(this.store);
  protected readonly dismissAlert = this.store.dismissAlert.bind(this.store);
  protected readonly dismissAlerts = this.store.dismissAlerts.bind(this.store);
  protected readonly acknowledge = this.store.acknowledge.bind(this.store);
  protected readonly alarmFor = this.store.alarmFor.bind(this.store);
  protected readonly age = this.positions.age.bind(this.positions);
}
