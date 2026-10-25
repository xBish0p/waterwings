import { TestBed } from '@angular/core/testing';
import { App } from './app';

describe('App shell', () => {
  beforeEach(() => {
    // No network in tests: every request answers with an empty list.
    spyOn(window, 'fetch').and.callFake((async () => new Response('[]', { status: 200 })) as typeof fetch);
  });

  it('switches between all top tabs without errors', async () => {
    const errors: string[] = [];
    spyOn(console, 'error').and.callFake((...a: unknown[]) => errors.push(a.map(String).join(' ')));
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    await fixture.whenStable();
    const el: HTMLElement = fixture.nativeElement;
    const tabs = [...el.querySelectorAll<HTMLButtonElement>('[role=tab]')];
    expect(tabs.map((t) => t.textContent?.trim())).toEqual(['Positions', 'Pool check', 'Track record', 'Settings']);
    for (const t of [...tabs.slice(1), tabs[0]]) {
      t.click();
      fixture.detectChanges();
      await fixture.whenStable();
      expect(t.getAttribute('aria-selected')).toBe('true');
      expect(tabs.filter((x) => x.getAttribute('aria-selected') === 'true').length).toBe(1);
    }
    expect(errors).toEqual([]);
    fixture.destroy();
  });
});
