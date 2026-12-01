import { DestroyRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { AlertSource } from './alerts';
import { AlertsStore, AlarmSource } from './alerts.store';
import { ALARM_ICON, ALARM_MAX_PLAYS, ALARM_REPEAT_MS, SNOOZE_MS, TimeStopCard, TitleCard } from './close-alarm';
import { AlertKind } from './monitor';
import { Assessment, Thresholds } from './models';
import { PositionsStore } from './positions.store';
import { SettingsService } from './settings.service';
import { Sound } from './sounds';

// Made-up row ids (wallet:pool), never real addresses.
const ROW = 'FakeWallet:FakePool';
const T0 = new Date(2026, 10, 30, 12, 0, 0).getTime();

interface Sent {
  title: string;
  options: NotificationOptions;
  n: { onclick: (() => void) | null; close: jasmine.Spy };
}

describe('AlertsStore', () => {
  let store: AlertsStore;
  let settings: SettingsService;
  let posts: { url: string; body: Record<string, unknown> }[];
  let sounds: Sound['id'][];
  let sent: Sent[];
  let permission: boolean;
  let titleCards: TitleCard[];
  let stopCards: TimeStopCard[];
  let opened: string[];
  let destroyers: (() => void)[];
  let savedTitle: string;

  const thresholds = (t: Partial<Thresholds>) => settings.thresholds.update((x) => ({ ...x, ...t }));
  const source: AlarmSource = { titleCards: () => titleCards, stopCards: () => stopCards, openCard: (id) => opened.push(id) };
  const destroyRef = { onDestroy: (f: () => void) => (destroyers.push(f), () => undefined) } as unknown as DestroyRef;

  beforeEach(() => {
    jasmine.clock().install();
    jasmine.clock().mockDate(new Date(T0));
    localStorage.removeItem('lp-close-advisor-timestops-fired');
    posts = [];
    sounds = [];
    sent = [];
    permission = true;
    titleCards = [];
    stopCards = [];
    opened = [];
    destroyers = [];
    savedTitle = document.title;
    spyOn(window, 'fetch').and.callFake((async (input: RequestInfo | URL, init?: RequestInit) => {
      posts.push({ url: String(input), body: JSON.parse(String(init?.body ?? '{}')) });
      return new Response('{}', { status: 200 });
    }) as typeof fetch);
    store = TestBed.inject(AlertsStore);
    settings = TestBed.inject(SettingsService);
    thresholds({ closeAlarm: 1, alertSound: 1, quietFromHour: -1, quietToHour: -1, timeStopAlarm: 0, upNudgeMin: 0, personalStopMin: 30 });
    const s = store as unknown as Record<string, unknown>;
    s['alertsOn'] = () => permission;
    s['playSound'] = (x: Sound) => sounds.push(x.id);
    s['notification'] = (title: string, options: NotificationOptions) => {
      const n = { onclick: null, close: jasmine.createSpy('close') };
      sent.push({ title, options, n });
      return n as unknown as Notification;
    };
  });

  afterEach(() => {
    destroyers.forEach((f) => f());
    jasmine.clock().uninstall();
    document.title = savedTitle;
  });

  describe('the alerts box', () => {
    it('adds alerts newest first, merges repeats, and logs the pool (never the wallet)', async () => {
      store.pushAlert(ROW, T0, 'fading', 'Fading: A-SOL', 'one');
      store.pushAlert('Other:Pool2', T0 + 1000, 'returning', 'Back: B-SOL', 'two');
      store.pushAlert(ROW, T0 + 2000, 'fading', 'Fading: A-SOL', 'three');
      expect(store.alerts().length).toBe(2);
      expect(store.sortedAlerts().map((a) => a.body)).toEqual(['three', 'two']);
      expect(store.alerts().find((a) => a.key === ROW)!.count).toBe(2);
      expect(store.alertByRow().get(ROW)!.body).toBe('three');
      await Promise.resolve();
      const logged = posts.filter((p) => p.url.endsWith('/api/journal/alerts-log')).map((p) => p.body);
      expect(logged.map((b) => b['id'])).toEqual([`${T0}:1`, `${T0 + 1000}:2`, `${T0 + 2000}:3`]);
      expect(logged[0]).toEqual({ id: `${T0}:1`, t: T0, kind: 'fading', title: 'Fading: A-SOL', body: 'one', pool: 'FakePool' });
      expect(JSON.stringify(logged)).not.toContain('FakeWallet');
    });

    it('labels and tones every alert kind and source as before', () => {
      const kinds: AlertKind[] = ['close', 'close-soon', 'returning', 'watch', 'fading'];
      expect(kinds.map((k) => store.alertLabel(k))).toEqual(['Close', 'Close soon', 'Opportunity', 'Watch', 'Fading']);
      expect(kinds.map((k) => store.alertLabel(k, 'sell-off'))).toEqual(Array(5).fill('Sell-off'));
      expect(kinds.map((k) => store.alertLabel(k, 'ting'))).toEqual(Array(5).fill('Ting'));
      expect(kinds.map((k) => store.alertTone(k))).toEqual(['close', 'watch', 'hold', 'watch', 'watch']);
    });

    it('shows a card its alert for an hour, and says when it only repeats the reason', () => {
      const positions = TestBed.inject(PositionsStore);
      const a = {
        holding: { wallet: { address: 'FakeWallet' }, poolAddress: 'FakePool', tokenX: 'A', tokenY: 'SOL' },
        verdict: 'Close',
        reasons: [{ criterion: 'Volume', level: 'Close', text: 'Volume faded to a third' }],
        risks: [],
      } as unknown as Assessment;
      spyOn(positions, 'headline').and.returnValue('Volume faded to a third');
      store.pushAlert(ROW, T0, 'close', 'Close A-SOL', 'Volume faded to a third');
      positions.clock.set(T0 + 59 * 60_000);
      expect(store.cardAlert(ROW)?.title).toBe('Close A-SOL');
      expect(store.cardAlertFor(a)?.repeat).toBeTrue();
      expect(store.cardAlertFor({ ...a, verdict: 'Hold' } as Assessment)?.repeat).toBeFalse();
      positions.clock.set(T0 + 60 * 60_000);
      expect(store.cardAlert(ROW)).toBeUndefined();
      expect(store.cardAlertFor(a)).toBeUndefined();
    });

    it('opens and closes a row history, tracks the scroll end, dismisses one or all', () => {
      store.toggleAlertHistory(3);
      expect(store.alertsOpen().has(3)).toBeTrue();
      store.toggleAlertHistory(3);
      expect(store.alertsOpen().has(3)).toBeFalse();
      store.onAlertsScroll({ scrollTop: 96, clientHeight: 100, scrollHeight: 200 } as HTMLElement);
      expect(store.alertsAtEnd()).toBeTrue();
      store.onAlertsScroll({ scrollTop: 50, clientHeight: 100, scrollHeight: 200 } as HTMLElement);
      expect(store.alertsAtEnd()).toBeFalse();
      store.pushAlert('K1', T0, 'watch', 'a', '');
      store.pushAlert('K2', T0, 'watch', 'b', '');
      store.dismissAlert(store.alerts().find((x) => x.key === 'K1')!.id);
      expect(store.alerts().map((x) => x.key)).toEqual(['K2']);
      store.dismissAlerts();
      expect(store.alerts()).toEqual([]);
    });
  });

  describe('notify', () => {
    // Every kind and source: the same sound and notification text as before the move.
    const cases: { kind: AlertKind; source?: AlertSource; sound: Sound['id'] }[] = [
      { kind: 'close', sound: 'close' },
      { kind: 'close-soon', sound: 'close-soon' },
      { kind: 'returning', sound: 'opportunity' },
      { kind: 'watch', sound: 'watch' },
      { kind: 'fading', sound: 'fading' },
      { kind: 'close', source: 'sell-off', sound: 'sell-off' },
      { kind: 'close-soon', source: 'sell-off', sound: 'close-soon' },
      { kind: 'returning', source: 'ting', sound: 'ting-open' },
      { kind: 'close', source: 'ting', sound: 'ting-open' },
    ];
    for (const c of cases) {
      it(`${c.kind}${c.source ? ` (${c.source})` : ''}: a row, a notification and the ${c.sound} sound`, () => {
        thresholds({ closeAlarm: 0 });
        store.notify(`${ROW}|x`, c.kind, 'Title', 'Body', c.source);
        expect(store.alerts().length).toBe(1);
        expect(store.alerts()[0]).toEqual(jasmine.objectContaining({ key: ROW, kind: c.kind, title: 'Title', body: 'Body', source: c.source }));
        expect(sent.map((s) => [s.title, s.options])).toEqual([['Title', { body: 'Body' }]]);
        expect(sounds).toEqual([c.sound]);
      });
    }

    it('says each position and kind once per 5 minutes', () => {
      store.notify(ROW, 'watch', 'W', 'b');
      store.notify(ROW, 'fading', 'F', 'b');
      jasmine.clock().mockDate(new Date(T0 + 5 * 60_000 - 1));
      store.notify(ROW, 'watch', 'W', 'b');
      expect(sent.map((s) => s.title)).toEqual(['W', 'F']);
      jasmine.clock().mockDate(new Date(T0 + 5 * 60_000));
      store.notify(ROW, 'watch', 'W', 'b');
      expect(sent.map((s) => s.title)).toEqual(['W', 'F', 'W']);
    });

    it('with notifications off: only the row; with sounds off: no sound', () => {
      permission = false;
      store.notify(ROW, 'watch', 'W', 'b');
      expect(store.alerts().length).toBe(1);
      expect(sent).toEqual([]);
      expect(sounds).toEqual([]);
      permission = true;
      thresholds({ alertSound: 0 });
      store.notify(ROW, 'fading', 'F', 'b');
      expect(sent.length).toBe(1);
      expect(sounds).toEqual([]);
    });
  });

  describe('Close alarm', () => {
    beforeEach(() => store.start(source, destroyRef));

    it('a Close raises the alarm: sticky CLOSE notification with the pair, siren at once, no plain Close sound', () => {
      titleCards = [{ rowId: ROW, pair: 'AAA-SOL', verdict: 'Close' }];
      store.notify(`${ROW}|fastdrop`, 'close', 'Fast drop: AAA-SOL', 'Down 12% in 5 min.');
      expect(store.alerts()[0].key).toBe(ROW);
      expect(sent.map((s) => [s.title, s.options])).toEqual([['CLOSE AAA-SOL', { body: 'Down 12% in 5 min.', requireInteraction: true, tag: `close:${ROW}` }]]);
      expect(sounds).toEqual(['close-alarm']);
      expect(store.closeAlarms().get(ROW)).toEqual({ rowId: ROW, pair: 'AAA-SOL', reason: 'Down 12% in 5 min.', t: T0, plays: 1, lastPlay: T0 });
      expect(store.alarmFor(ROW)).toBeDefined();
      // A second Close for the same position while it rings: no new alarm.
      store.notify(ROW, 'close', 'Close AAA-SOL', 'again');
      expect(sent.length).toBe(1);
    });

    it("uses the alert's title as the name when the card isn't known, and ignores Ting Closes", () => {
      store.notify(ROW, 'close', 'Close X-SOL', 'r');
      expect(sent[0].title).toBe('CLOSE Close X-SOL');
      store.notify('ting:Pool9', 'close', 'Ting: Y-SOL', 'r', 'ting');
      expect(store.closeAlarms().has('ting:Pool9')).toBeFalse();
      expect(sent[1].title).toBe('Ting: Y-SOL');
    });

    it('clicking the notification focuses the window, brings up the card and closes it', () => {
      const focus = spyOn(window, 'focus');
      store.notify(ROW, 'close', 'Close X-SOL', 'r');
      sent[0].n.onclick!();
      expect(focus).toHaveBeenCalled();
      expect(opened).toEqual([ROW]);
      expect(sent[0].n.close).toHaveBeenCalled();
    });

    it('the siren repeats every 30 s, 5 times at most, one alarm at a time', () => {
      // Both cards stay open (the 1 s title timer drops an alarm whose card is gone).
      titleCards = [{ rowId: 'A', pair: 'A-SOL', verdict: 'Close' }, { rowId: 'B', pair: 'B-SOL', verdict: 'Close' }];
      store.notify('A', 'close', 'A', 'r');
      store.notify('B', 'close', 'B', 'r');
      // Each rang when raised (one siren per tick: B's raise came after A had just played).
      expect(sounds).toEqual(['close-alarm', 'close-alarm']);
      expect(store.closeAlarms().get('A')!.plays).toBe(1);
      expect(store.closeAlarms().get('B')!.plays).toBe(1);
      sounds = [];
      jasmine.clock().tick(5_000);
      expect(sounds).toEqual([]);
      jasmine.clock().tick(ALARM_REPEAT_MS - 5_000);
      expect(sounds).toEqual(['close-alarm']);
      jasmine.clock().tick(5_000);
      expect(sounds).toEqual(['close-alarm', 'close-alarm']);
      jasmine.clock().tick(10 * ALARM_REPEAT_MS);
      expect(store.closeAlarms().get('A')!.plays).toBe(ALARM_MAX_PLAYS);
      expect(store.closeAlarms().get('B')!.plays).toBe(ALARM_MAX_PLAYS);
    });

    it('snooze hides it for 10 minutes and restarts the siren count; acknowledge stops it', () => {
      store.notify(ROW, 'close', 'C', 'r');
      store.snoozeAlarm(ROW);
      expect(store.closeAlarms().get(ROW)).toEqual(jasmine.objectContaining({ plays: 0, lastPlay: undefined, snoozedUntil: T0 + SNOOZE_MS }));
      const positions = TestBed.inject(PositionsStore);
      positions.clock.set(T0 + SNOOZE_MS - 1);
      expect(store.alarmFor(ROW)).toBeUndefined();
      positions.clock.set(T0 + SNOOZE_MS);
      expect(store.alarmFor(ROW)).toBeDefined();
      store.acknowledge(ROW);
      expect(store.closeAlarms().size).toBe(0);
      store.snoozeAlarm(ROW);
      expect(store.closeAlarms().size).toBe(0);
    });

    it('in quiet hours: the alarm and the row, but no notification and no siren', () => {
      thresholds({ quietFromHour: 11, quietToHour: 13 });
      store.notify(ROW, 'close', 'C', 'r');
      expect(store.closeAlarms().has(ROW)).toBeTrue();
      expect(store.alerts().length).toBe(1);
      expect(sent).toEqual([]);
      expect(sounds).toEqual([]);
      expect(store.closeAlarms().get(ROW)!.plays).toBe(1);
    });

    it('flashes the tab title and icon while an alarm rings, and drops it when its card closes', () => {
      const link = document.createElement('link');
      link.rel = 'icon';
      link.href = 'http://localhost/favicon.ico';
      document.head.appendChild(link);
      destroyers.forEach((f) => f());
      destroyers = [];
      document.title = 'LP Close Advisor';
      store.start(source, destroyRef);
      titleCards = [{ rowId: ROW, pair: 'AAA-SOL', verdict: 'Close' }, { rowId: 'Other', pair: 'BBB-SOL', verdict: 'Watch' }];
      jasmine.clock().tick(1_000);
      expect(document.title).toBe('CLOSE AAA-SOL · LP Close Advisor');
      store.notify(ROW, 'close', 'C', 'r');
      jasmine.clock().tick(1_000);
      expect(document.title).toBe('🔴 CLOSE AAA-SOL');
      expect(link.href).toBe(ALARM_ICON);
      jasmine.clock().tick(1_000);
      expect(document.title).toBe('LP Close Advisor');
      expect(link.href).toBe('http://localhost/favicon.ico');
      titleCards = [titleCards[1]];
      jasmine.clock().tick(1_000);
      expect(store.closeAlarms().size).toBe(0);
      expect(document.title).toBe('Watch BBB-SOL · LP Close Advisor');
      link.remove();
    });

    it('time stop: one Close alarm per position, kept across reloads; the up nudge is a Close soon', () => {
      thresholds({ timeStopAlarm: 1, upNudgeMin: 20, personalStopMin: 30 });
      titleCards = [{ rowId: ROW, pair: 'AAA-SOL', verdict: 'Hold' }, { rowId: 'Up', pair: 'UUU-SOL', verdict: 'Hold' }];
      stopCards = [
        { rowId: ROW, pair: 'AAA-SOL', since: T0 - 31 * 60_000, pct: -2 },
        { rowId: 'Up', pair: 'UUU-SOL', since: T0 - 21 * 60_000, pct: 3 },
      ];
      jasmine.clock().tick(5_000);
      expect(store.closeAlarms().has(ROW)).toBeTrue();
      expect(sent.map((s) => [s.title, s.options.body])).toEqual([
        ['CLOSE AAA-SOL', 'Open 31 min, down 2.0%. Past your 30 min time stop: closing around here beat holding on in your history, up or down.'],
        ['Up at 21 min: UUU-SOL', 'Up 3.0%. Your runs that were up 20 minutes in did better closed then than held on. Time stop at 30 min.'],
      ]);
      expect(store.alerts().find((a) => a.key === ROW)!.title).toBe('Time stop: AAA-SOL');
      expect(store.alerts().find((a) => a.key === 'Up')!.kind).toBe('close-soon');
      expect(sounds).toContain('close-soon');
      expect(JSON.parse(localStorage.getItem('lp-close-advisor-timestops-fired')!)).toEqual([`${ROW}@${T0 - 31 * 60_000}`, `Up@${T0 - 21 * 60_000}:up`]);
      sent = [];
      jasmine.clock().tick(60_000);
      expect(sent).toEqual([]);
      // A reload reads what already fired.
      const again = TestBed.runInInjectionContext(() => new AlertsStore());
      expect((again as unknown as { timeStopsFired: Set<string> }).timeStopsFired.size).toBe(2);
    });
  });
});
