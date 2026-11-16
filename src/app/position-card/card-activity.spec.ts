import { ActivityEvent, activityTime, activityTone } from './card-activity';

const ev = (level: string): ActivityEvent => ({ t: 0, kind: 'alert', level, text: '' });

describe('card activity', () => {
  it('colours events by level', () => {
    expect(activityTone(ev('close'))).toBe('close');
    expect(activityTone(ev('Close'))).toBe('close');
    expect(activityTone(ev('close-soon'))).toBe('watch');
    expect(activityTone(ev('Watch'))).toBe('watch');
    expect(activityTone(ev('Stay'))).toBe('hold');
    expect(activityTone({ t: 0, kind: 'seen', text: '' })).toBe('muted');
  });

  it('shows the time alone today and with the date before', () => {
    const now = new Date(2026, 10, 16, 16, 30).getTime();
    expect(activityTime(new Date(2026, 10, 16, 9, 5).getTime(), now)).toBe('09:05');
    expect(activityTime(new Date(2026, 10, 15, 23, 59).getTime(), now)).toBe('15 Nov 23:59');
  });
});
