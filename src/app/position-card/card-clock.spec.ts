import { TestBed } from '@angular/core/testing';
import { CardClock, clockText, clockTone, stopText } from './card-clock';

const MIN = 60_000;

describe('card clock', () => {
  it('shows m:ss under an hour, then hours and minutes', () => {
    expect(clockText(0)).toBe('0:00');
    expect(clockText(12 * MIN + 41_000)).toBe('12:41');
    expect(clockText(59 * MIN + 59_000)).toBe('59:59');
    expect(clockText(67 * MIN)).toBe('1h 07m');
    expect(clockText((19 * 60 + 46) * MIN)).toBe('19h 46m');
  });

  it('turns amber 10 minutes before your time stop and red at it; neutral with no time stop', () => {
    expect(clockTone(19 * MIN, 0.5)).toBe('young');
    expect(clockTone(20 * MIN, 0.5)).toBe('near');
    expect(clockTone(30 * MIN, 0.5)).toBe('past');
    expect(clockTone(109 * MIN, 2)).toBe('young');
    expect(clockTone(110 * MIN, 2)).toBe('near');
    expect(clockTone(5 * 60 * MIN, 0)).toBe('none');
    expect(stopText(0.5)).toBe('30m');
    expect(stopText(2)).toBe('2h');
    expect(stopText(1.5)).toBe('1h 30m');
  });

  it('counts from the run start it is given and says when it is past the time stop', () => {
    const f = TestBed.createComponent(CardClock);
    f.componentRef.setInput('since', Date.now() - 31.5 * MIN);
    f.componentRef.setInput('stopHours', 0.5);
    f.detectChanges();
    const el: HTMLElement = f.nativeElement;
    expect(el.textContent).toContain('31:');
    expect(el.classList).toContain('text-close');
    expect(el.getAttribute('title')).toContain('past your 30m time stop');
    f.destroy();
  });
});

describe('time stop in minutes', () => {
  it('a short stop turns amber for its last half, not 10 minutes', () => {
    expect(clockTone(7 * MIN, 0.25)).toBe('young');
    expect(clockTone(8 * MIN, 0.25)).toBe('near');
    expect(clockTone(15 * MIN, 0.25)).toBe('past');
  });
});
