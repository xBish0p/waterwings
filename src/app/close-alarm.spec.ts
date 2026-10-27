import { ALARM_MAX_PLAYS, ALARM_REPEAT_MS, Alarm, SNOOZE_MS, alarmActive, inQuietHours, sirenDue } from './close-alarm';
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
