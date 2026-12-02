import { TestBed } from '@angular/core/testing';
import { AppearanceSettings } from './appearance-settings';
import { headings, provideFakes } from './settings-fakes.spec';

describe('AppearanceSettings', () => {
  it('shows the theme buttons with the current one pressed, and sets a theme on click', () => {
    const f = provideFakes();
    const fixture = TestBed.createComponent(AppearanceSettings);
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('[aria-label="Appearance"]')).not.toBeNull();
    expect(headings(el)).toEqual(['Appearance', 'Theme']);
    const buttons = [...el.querySelectorAll<HTMLButtonElement>('[aria-label="Theme"] button')];
    expect(buttons.map((b) => b.textContent?.trim())).toEqual(['Dark', 'Light', 'System']);
    expect(buttons[0].getAttribute('aria-pressed')).toBe('true');
    buttons[1].click();
    expect(f.uiPrefs.setTheme).toHaveBeenCalledWith('light');
    expect(el.querySelectorAll('option').length).toBe(5);
    expect(el.textContent).toContain('Neutral');
  });
});
