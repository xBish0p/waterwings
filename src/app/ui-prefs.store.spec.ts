import { ApplicationRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { UiPrefsStore, parseBaseColor, parseTab, parseTheme } from './ui-prefs.store';

const KEYS = ['theme', 'base', 'tab', 'privacy', 'rail', 'cards-open'].map((k) => `lp-close-advisor-${k}`);

describe('UiPrefsStore', () => {
  let saved: Record<string, string | null>;
  let darkClass: boolean;
  let base: string | null;
  beforeEach(() => {
    saved = Object.fromEntries(KEYS.map((k) => [k, localStorage.getItem(k)]));
    KEYS.forEach((k) => localStorage.removeItem(k));
    darkClass = document.documentElement.classList.contains('dark');
    base = document.documentElement.getAttribute('data-base');
  });
  afterEach(() => {
    TestBed.resetTestingModule();
    for (const k of KEYS) {
      const v = saved[k];
      if (v === null) localStorage.removeItem(k);
      else localStorage.setItem(k, v);
    }
    document.documentElement.classList.toggle('dark', darkClass);
    if (base === null) document.documentElement.removeAttribute('data-base');
    else document.documentElement.setAttribute('data-base', base);
  });

  const flush = () => TestBed.inject(ApplicationRef).tick();

  it('parses saved values, falling back to the defaults', () => {
    expect(parseTheme(null)).toBe('dark');
    expect(parseTheme('light')).toBe('light');
    expect(parseTheme('system')).toBe('system');
    expect(parseTheme('pink')).toBe('dark');
    expect(parseBaseColor(undefined)).toBe('stone');
    expect(parseBaseColor('zinc')).toBe('zinc');
    expect(parseBaseColor('teal')).toBe('stone');
    expect(parseTab(null)).toBe('positions');
    expect(parseTab('record')).toBe('record');
    expect(parseTab('changes')).toBe('changes');
    expect(parseTab('nope')).toBe('positions');
  });

  it('defaults: dark, stone, Positions, privacy on, rail open, cards closed', () => {
    const s = TestBed.inject(UiPrefsStore);
    expect(s.theme()).toBe('dark');
    expect(s.baseColor()).toBe('stone');
    expect(s.tab()).toBe('positions');
    expect(s.privacy()).toBeTrue();
    expect(s.railFolded()).toBeFalse();
    expect(s.cardsOpenDefault()).toBeFalse();
  });

  it('loads what was saved under the existing keys', () => {
    localStorage.setItem('lp-close-advisor-theme', 'light');
    localStorage.setItem('lp-close-advisor-base', 'slate');
    localStorage.setItem('lp-close-advisor-tab', 'settings');
    localStorage.setItem('lp-close-advisor-privacy', 'off');
    localStorage.setItem('lp-close-advisor-rail', '1');
    localStorage.setItem('lp-close-advisor-cards-open', '1');
    const s = TestBed.inject(UiPrefsStore);
    expect(s.theme()).toBe('light');
    expect(s.baseColor()).toBe('slate');
    expect(s.tab()).toBe('settings');
    expect(s.privacy()).toBeFalse();
    expect(s.railFolded()).toBeTrue();
    expect(s.cardsOpenDefault()).toBeTrue();
  });

  it('saves every change', () => {
    const s = TestBed.inject(UiPrefsStore);
    s.setTheme('system');
    s.setBaseColor('gray');
    s.setTab('check');
    s.togglePrivacy();
    s.setRailFolded(true);
    s.setCardsOpenDefault(true);
    expect(localStorage.getItem('lp-close-advisor-theme')).toBe('system');
    expect(localStorage.getItem('lp-close-advisor-base')).toBe('gray');
    expect(localStorage.getItem('lp-close-advisor-tab')).toBe('check');
    expect(localStorage.getItem('lp-close-advisor-privacy')).toBe('off');
    expect(localStorage.getItem('lp-close-advisor-rail')).toBe('1');
    expect(localStorage.getItem('lp-close-advisor-cards-open')).toBe('1');
    s.togglePrivacy();
    s.setRailFolded(false);
    expect(localStorage.getItem('lp-close-advisor-privacy')).toBe('on');
    expect(localStorage.getItem('lp-close-advisor-rail')).toBe('0');
  });

  it('an unknown base colour falls back to stone', () => {
    const s = TestBed.inject(UiPrefsStore);
    s.setBaseColor('teal');
    expect(s.baseColor()).toBe('stone');
    expect(localStorage.getItem('lp-close-advisor-base')).toBe('stone');
  });

  it('masks addresses while privacy is on', () => {
    const s = TestBed.inject(UiPrefsStore);
    const addr = 'FakeWa11et11111111111111111111111111111111111';
    expect(s.walletText(addr)).toBe('••••');
    s.togglePrivacy();
    expect(s.walletText(addr)).not.toBe('••••');
    expect(s.walletText(addr).length).toBeLessThan(addr.length);
  });

  it('Ctrl+Shift+H toggles privacy', () => {
    const s = TestBed.inject(UiPrefsStore);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'H', ctrlKey: true, shiftKey: true }));
    expect(s.privacy()).toBeFalse();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'h', ctrlKey: true }));
    expect(s.privacy()).toBeFalse();
  });

  it('applies the theme and base colour to <html>', () => {
    const s = TestBed.inject(UiPrefsStore);
    const root = document.documentElement;
    flush();
    expect(root.classList.contains('dark')).toBeTrue();
    expect(root.hasAttribute('data-base')).toBeFalse();
    s.setTheme('light');
    s.setBaseColor('zinc');
    flush();
    expect(root.classList.contains('dark')).toBeFalse();
    expect(root.getAttribute('data-base')).toBe('zinc');
    s.setTheme('system');
    flush();
    expect(root.classList.contains('dark')).toBe(matchMedia('(prefers-color-scheme: dark)').matches);
    s.setBaseColor('stone');
    flush();
    expect(root.hasAttribute('data-base')).toBeFalse();
  });
});
