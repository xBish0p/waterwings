import { ALARM_MAX_PLAYS, ALARM_REPEAT_MS, Alarm, SNOOZE_MS, TitleCard, alarmActive, inQuietHours, liveAlarms, sirenDue, tabTitle, timeStopsDue, upNudgesDue } from './close-alarm';
import { SOUNDS } from './sounds';

describe('Close alarm', () => {
  const alarm = (patch: Partial<Alarm> = {}): Alarm => ({ rowId: 'r', pair: 'NIO-SOL', reason: 'x', t: 0, plays: 0, ...patch });

  it('rings at once, then every 30 s, at most 5 times', () => {
    expect(sirenDue(alarm(), 0)).toBeTrue();
    expect(sirenDue(alarm({ plays: 1, lastPlay: 0 }), ALARM_REPEAT_MS - 1)).toBeFalse();
    expect(sirenDue(alarm({ plays: 1, lastPlay: 0 }), ALARM_REPEAT_MS)).toBeTrue();
    expect(sirenDue(alarm({ plays: ALARM_MAX_PLAYS, lastPlay: 0 }), 10 * ALARM_REPEAT_MS)).toBeFalse();
  });

  it('goes quiet while snoozed, then shows again', () => {
    const a = alarm({ snoozedUntil: SNOOZE_MS });
    expect(alarmActive(a, SNOOZE_MS - 1)).toBeFalse();
    expect(sirenDue(a, SNOOZE_MS - 1)).toBeFalse();
    expect(alarmActive(a, SNOOZE_MS)).toBeTrue();
  });

  it('knows quiet hours, across midnight too, and off by default', () => {
    const at = (h: number, m = 0) => new Date(2026, 9, 27, h, m);
    expect(inQuietHours(at(23), 22, 7)).toBeTrue();
    expect(inQuietHours(at(6, 59), 22, 7)).toBeTrue();
    expect(inQuietHours(at(7), 22, 7)).toBeFalse();
    expect(inQuietHours(at(13), 12, 14)).toBeTrue();
    expect(inQuietHours(at(23), -1, -1)).toBeFalse();
  });

  it('has its own louder siren, unlike any other sound', () => {
    const siren = SOUNDS.find((s) => s.id === 'close-alarm')!;
    expect(siren.gain).toBeGreaterThan(0.15);
    const pattern = (s: (typeof SOUNDS)[number]) => s.notes.map((n) => n.f).join(',');
    expect(SOUNDS.filter((s) => pattern(s) === pattern(siren)).length).toBe(1);
  });
});

describe('tab title', () => {
  const alarm = (rowId: string, pair: string): Alarm => ({ rowId, pair, reason: 'x', t: 0, plays: 0 });
  const card = (rowId: string, pair: string, verdict: TitleCard['verdict']): TitleCard => ({ rowId, pair, verdict });

  it('drops an alarm once its position is gone, and keeps one on a card that still says Watch', () => {
    const alarms = new Map([['ai', alarm('ai', 'AI-SOL')], ['food', alarm('food', 'FOOD-SOL')]]);
    const kept = liveAlarms(alarms, [card('food', 'FOOD-SOL', 'Watch')]);
    expect([...kept.keys()]).toEqual(['food']);
  });

  it('follows the worst open card: flashing for an alarm, then Close, Watch, else the plain name', () => {
    const cards = [card('food', 'FOOD-SOL', 'Watch'), card('amd', 'AMD-SOL', 'Hold')];
    expect(tabTitle(cards, [], 'LP Close Advisor', false)).toBe('Watch FOOD-SOL · LP Close Advisor');
    expect(tabTitle([card('amd', 'AMD-SOL', 'Hold')], [], 'LP Close Advisor', false)).toBe('LP Close Advisor');
    expect(tabTitle([], [], 'LP Close Advisor', false)).toBe('LP Close Advisor');
    expect(tabTitle([...cards, card('ai', 'AI-SOL', 'Close')], [], 'LP Close Advisor', false)).toBe('CLOSE AI-SOL · LP Close Advisor');
    const ring = [alarm('ai', 'AI-SOL'), alarm('nio', 'NIO-SOL')];
    expect(tabTitle(cards, ring, 'LP Close Advisor', true)).toBe('🔴 CLOSE AI-SOL +1');
    expect(tabTitle(cards, ring, 'LP Close Advisor', false)).toBe('LP Close Advisor');
  });
});

describe('time stop alarm', () => {
  const MIN = 60_000;
  const now = 100 * MIN;
  it('fires once a position reaches the time stop, up or down, and once only per position', () => {
    const cards = [
      { rowId: 'up', pair: 'FOOD-SOL', since: now - 31 * MIN, pct: 2.14 },
      { rowId: 'down', pair: 'AMD-SOL', since: now - 45 * MIN, pct: -3 },
      { rowId: 'young', pair: 'X-SOL', since: now - 29 * MIN, pct: -9 },
      { rowId: 'unknown', pair: 'Y-SOL' },
    ];
    const due = timeStopsDue(cards, 30, now, new Set());
    expect(due.map((d) => d.rowId)).toEqual(['up', 'down']);
    expect(due[0].title).toBe('Time stop: FOOD-SOL');
    expect(due[0].body).toContain('Open 31 min, up 2.1%');
    expect(due[1].body).toContain('down 3.0%');
    expect(timeStopsDue(cards, 30, now, new Set(due.map((d) => d.key)))).toEqual([]);
    // A new position in the same card slot (a later open time) alarms again.
    expect(timeStopsDue([{ ...cards[0], since: now - 30 * MIN }], 30, now, new Set(due.map((d) => d.key))).length).toBe(1);
    expect(timeStopsDue(cards, 0, now, new Set())).toEqual([]);
  });
});

describe('up-early nudge', () => {
  const MIN = 60_000;
  const now = 100 * MIN;
  it('nudges once when up at 20 min, not when down, not before 20 or once at the time stop', () => {
    const cards = [
      { rowId: 'up', pair: 'FOOD-SOL', since: now - 21 * MIN, pct: 2.1 },
      { rowId: 'down', pair: 'AMD-SOL', since: now - 21 * MIN, pct: -1 },
      { rowId: 'early', pair: 'X-SOL', since: now - 19 * MIN, pct: 5 },
      { rowId: 'late', pair: 'Y-SOL', since: now - 31 * MIN, pct: 5 },
    ];
    const due = upNudgesDue(cards, 20, 30, now, new Set());
    expect(due.map((d) => d.rowId)).toEqual(['up']);
    expect(due[0].title).toBe('Up at 21 min: FOOD-SOL');
    expect(upNudgesDue(cards, 20, 30, now, new Set([due[0].key]))).toEqual([]);
    expect(upNudgesDue(cards, 0, 30, now, new Set())).toEqual([]);
  });
});
