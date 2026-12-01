import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { AlertRow, AlertSource, addAlert, repeatsReason, sortAlerts } from './alerts';
import { AlertKind } from './monitor';
import { Assessment } from './models';
import { SettingsService } from './settings.service';
import { PositionsStore } from './positions.store';
import { postJson } from './http';
import { ALARM_ICON, Alarm, SNOOZE_MS, TimeStopCard, TitleCard, alarmActive, inQuietHours, liveAlarms, sirenDue, tabTitle, timeStopsDue, upNudgesDue } from './close-alarm';
import { SOUNDS, Sound, play, soundFor } from './sounds';

/**
 * What the alarm needs from the page while the open positions still live in App (until WP-2c moves
 * them into PositionsStore): the open cards, and bringing a card up when its notification is clicked.
 */
export interface AlarmSource {
  /** Open cards for the tab title and the alarm's pair name. */
  titleCards(): TitleCard[];
  /** Open cards for the time stop (with their open time and PnL %). */
  stopCards(): TimeStopCard[];
  openCard(rowId: string): void;
}

const TIME_STOPS_KEY = 'lp-close-advisor-timestops-fired';

/**
 * The alerts box, desktop notifications and sounds, and the Close alarm (siren, sticky notification,
 * flashing tab, time stops). App and the position cards read it; App's refreshes raise alerts through
 * `notify` and `pushAlert`.
 */
@Injectable({ providedIn: 'root' })
export class AlertsStore {
  private readonly settings = inject(SettingsService);
  private readonly positions = inject(PositionsStore);
  private source: AlarmSource = { titleCards: () => [], stopCards: () => [], openCard: () => undefined };

  // ---- Alerts box

  /**
   * Alerts raised this session (Close, sell-offs, Ting opportunities), newest first. Repeats of the
   * same alert within two minutes merge into one row (see addAlert).
   */
  readonly alerts = signal<AlertRow[]>([]);
  /** Rows whose earlier alerts are shown. */
  readonly alertsOpen = signal<ReadonlySet<number>>(new Set());
  /** Whether the alerts list is scrolled to its end (hides the fade). */
  readonly alertsAtEnd = signal(false);
  /** The newest alert per position (by row id), for the cards. */
  readonly alertByRow = computed(() => {
    const m = new Map<string, AlertRow>();
    for (const a of this.alerts()) if (!m.has(a.key)) m.set(a.key, a);
    return m;
  });
  private alertSeq = 0;
  /** Newest first (see sortAlerts). */
  readonly sortedAlerts = computed(() => sortAlerts(this.alerts()));
  readonly alertsCollapsed = signal(false);

  /** Adds an alert, merging repeats for the same position or token into one row with a count. */
  pushAlert(key: string, t: number, kind: AlertKind, title: string, body: string, source?: AlertSource): void {
    this.alerts.update((list) => addAlert(list, ++this.alertSeq, key, { t, kind, title, body, source }));
    // Logged for the closed-position view: the pool (never the wallet), what and when.
    const pool = key.includes(':') ? key.split(':').pop() : undefined;
    void postJson(`${location.origin}/api/journal/alerts-log`, { id: `${t}:${this.alertSeq}`, t, kind, source, title, body, pool }).catch(() => undefined);
  }

  /** The chip for an alert: where it came from for sell-offs and Ting, otherwise what it means. */
  alertLabel(kind: AlertKind, source?: AlertSource): string {
    if (source === 'sell-off') return 'Sell-off';
    if (source === 'ting') return 'Ting';
    return kind === 'close' ? 'Close' : kind === 'close-soon' ? 'Close soon' : kind === 'returning' ? 'Opportunity' : kind === 'watch' ? 'Watch' : 'Fading';
  }

  /** Close is red, warnings amber, opportunities green. */
  alertTone(kind: AlertKind): 'close' | 'watch' | 'hold' {
    return kind === 'close' ? 'close' : kind === 'returning' ? 'hold' : 'watch';
  }

  /** A position's latest alert, if it is under an hour old. */
  cardAlert(rowId: string): AlertRow | undefined {
    const al = this.alertByRow().get(rowId);
    return al && this.positions.clock() - al.t < 60 * 60_000 ? al : undefined;
  }

  /** The card's latest alert, and whether it only repeats the reason line above it. */
  cardAlertFor(a: Assessment): { al: AlertRow; repeat: boolean } | undefined {
    const al = this.cardAlert(this.positions.rowId(a));
    if (!al) return undefined;
    return { al, repeat: a.verdict !== 'Hold' && repeatsReason(al, this.positions.headline(a), a.verdict) };
  }

  toggleAlertHistory(id: number): void {
    this.alertsOpen.update((s) => {
      const next = new Set(s);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  onAlertsScroll(el: HTMLElement): void {
    this.alertsAtEnd.set(el.scrollTop + el.clientHeight >= el.scrollHeight - 4);
  }

  dismissAlert(id: number): void {
    this.alerts.update((list) => list.filter((a) => a.id !== id));
  }

  dismissAlerts(): void {
    this.alerts.set([]);
  }

  // ---- Desktop notifications and sounds

  enableAlerts(): void {
    if ('Notification' in window) Notification.requestPermission();
  }

  readonly alertsOn = () => 'Notification' in window && Notification.permission === 'granted';

  /** Last notify per position and kind, for the 5-minute repeat guard. */
  private readonly lastAlert = new Map<string, number>();

  /** Desktop notification (and optional sound), at most once per position and kind per 5 minutes. */
  notify(rowId: string, kind: AlertKind, title: string, body: string, source?: AlertSource): void {
    const key = `${rowId}|${kind}`;
    const now = Date.now();
    if (now - (this.lastAlert.get(key) ?? 0) < 5 * 60_000) return;
    this.lastAlert.set(key, now);
    this.pushAlert(rowId.split('|')[0], now, kind, title, body, source);
    // A Close on a position you hold raises the Close alarm (Ting alerts are about pools you don't hold).
    if (kind === 'close' && source !== 'ting' && this.settings.thresholds().closeAlarm) return this.raiseAlarm(rowId.split('|')[0], title, body);
    if (!this.alertsOn()) return;
    this.notification(title, { body });
    if (this.settings.thresholds().alertSound) this.playSound(soundFor(kind, source));
  }

  /** A browser notification (a seam for the spec). */
  protected notification(title: string, options: NotificationOptions): Notification {
    return new Notification(title, options);
  }

  /** Plays a sound (a seam for the spec). */
  protected playSound(sound: Sound): void {
    play(sound);
  }

  // ---- Close alarm (close-alarm.ts)

  /** Close alarms not yet acknowledged, by position. */
  readonly closeAlarms = signal<Map<string, Alarm>>(new Map());
  private readonly sirenSound = SOUNDS.find((s) => s.id === 'close-alarm')!;

  quiet(): boolean {
    const t = this.settings.thresholds();
    return inQuietHours(new Date(), t.quietFromHour, t.quietToHour);
  }

  /**
   * Starts the alarm: checked every 5 s (the siren repeats every 30 s, at most 5 times), and the tab title and icon flash every second while one
   * is unacknowledged. `source` gives the open cards (App's positions, until they move to a store).
   */
  start(source: AlarmSource, destroyRef: DestroyRef): void {
    this.source = source;
    const alarmTimer = setInterval(() => this.alarmTick(), 5_000);
    destroyRef.onDestroy(() => clearInterval(alarmTimer));
    const baseTitle = document.title;
    const iconLink = document.querySelector<HTMLLinkElement>('link[rel~="icon"]');
    const baseIcon = iconLink?.href;
    let flashOn = false;
    const flashTimer = setInterval(() => {
      const now = Date.now();
      // The title follows the cards open now; an alarm whose card closed or left Close is dropped.
      const cards = this.source.titleCards();
      const kept = liveAlarms(this.closeAlarms(), cards);
      if (kept.size !== this.closeAlarms().size) this.closeAlarms.set(kept);
      const active = [...kept.values()].filter((a) => alarmActive(a, now));
      flashOn = active.length ? !flashOn : false;
      const title = tabTitle(cards, active, baseTitle, flashOn);
      if (document.title !== title) document.title = title;
      const icon = flashOn ? ALARM_ICON : baseIcon;
      if (iconLink && icon && iconLink.href !== icon) iconLink.href = icon;
    }, 1_000);
    destroyRef.onDestroy(() => clearInterval(flashTimer));
  }

  /** A position turned Close: siren now and every 30 s, sticky notification, flashing tab, ringed card. */
  raiseAlarm(rowId: string, title: string, reason: string): void {
    if (this.closeAlarms().has(rowId)) return;
    const pair = this.source.titleCards().find((c) => c.rowId === rowId)?.pair ?? title;
    const now = Date.now();
    const alarm: Alarm = { rowId, pair, reason, t: now, plays: 0 };
    this.closeAlarms.update((m) => new Map(m).set(rowId, alarm));
    if (this.alertsOn() && !this.quiet()) {
      const n = this.notification(`CLOSE ${pair}`, { body: reason, requireInteraction: true, tag: `close:${rowId}` });
      n.onclick = () => {
        window.focus();
        this.source.openCard(rowId);
        n.close();
      };
    }
    this.alarmTick();
  }

  /** Positions whose time stop already alarmed (card and open time), kept across reloads. */
  private readonly timeStopsFired = new Set<string>(this.loadTimeStops());
  private loadTimeStops(): string[] {
    try {
      return JSON.parse(localStorage.getItem(TIME_STOPS_KEY) ?? '[]');
    } catch {
      return [];
    }
  }

  /** At your time stop, up or down: the Close alarm (and the alert list), once per position. */
  timeStopTick(): void {
    const t = this.settings.thresholds();
    if (!t.timeStopAlarm && !t.upNudgeMin) return;
    const cards = this.source.stopCards();
    const due = t.timeStopAlarm ? timeStopsDue(cards, t.personalStopMin, Date.now(), this.timeStopsFired) : [];
    // The soft nudge: one chime and an alert row (close-soon), no siren.
    const nudges = upNudgesDue(cards, t.upNudgeMin, t.personalStopMin, Date.now(), this.timeStopsFired);
    if (!due.length && !nudges.length) return;
    for (const d of due) {
      this.timeStopsFired.add(d.key);
      this.notify(`${d.rowId}|timestop`, 'close', d.title, d.body);
    }
    for (const d of nudges) {
      this.timeStopsFired.add(d.key);
      this.notify(`${d.rowId}|upnudge`, 'close-soon', d.title, d.body);
    }
    // Keep only open positions' keys.
    const open = new Set(cards.map((c) => c.rowId));
    const keep = [...this.timeStopsFired].filter((k) => open.has(k.split('@')[0]));
    try {
      localStorage.setItem(TIME_STOPS_KEY, JSON.stringify(keep));
    } catch {}
  }

  /** Every few seconds: play the siren again when due (not in quiet hours, sounds on). */
  alarmTick(): void {
    this.timeStopTick();
    const now = Date.now();
    const sound = this.settings.thresholds().alertSound && this.alertsOn() && !this.quiet();
    let changed = false;
    const next = new Map(this.closeAlarms());
    for (const [id, a] of next) {
      if (!sirenDue(a, now)) continue;
      if (sound) this.playSound(this.sirenSound);
      next.set(id, { ...a, plays: a.plays + 1, lastPlay: now });
      changed = true;
      break; // one siren at a time
    }
    if (changed) this.closeAlarms.set(next);
  }

  /** Stops a position's alarm (button on the card or in the alerts list, notification click, opening the card). */
  acknowledge(rowId: string): void {
    if (!this.closeAlarms().has(rowId)) return;
    this.closeAlarms.update((m) => {
      const n = new Map(m);
      n.delete(rowId);
      return n;
    });
  }

  snoozeAlarm(rowId: string): void {
    this.closeAlarms.update((m) => {
      const a = m.get(rowId);
      return a ? new Map(m).set(rowId, { ...a, snoozedUntil: Date.now() + SNOOZE_MS, plays: 0, lastPlay: undefined }) : m;
    });
  }

  /** The alarm showing on a card (not snoozed). */
  alarmFor(rowId: string): Alarm | undefined {
    const a = this.closeAlarms().get(rowId);
    return a && alarmActive(a, this.positions.clock()) ? a : undefined;
  }
}
