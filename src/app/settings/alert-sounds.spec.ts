import { TestBed } from '@angular/core/testing';
import { SOUNDS } from '../sounds';
import { AlertSounds } from './alert-sounds';

describe('AlertSounds', () => {
  it('lists every sound with a play button', () => {
    const fixture = TestBed.createComponent(AlertSounds);
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('[aria-label="Alert sounds"]')).not.toBeNull();
    expect(el.querySelectorAll('li').length).toBe(SOUNDS.length);
    expect(el.querySelector(`[aria-label="Play the ${SOUNDS[0].label} sound"]`)).not.toBeNull();
  });
});
