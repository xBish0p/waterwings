import { DestroyRef, Injectable, effect, inject, signal } from '@angular/core';
import { short } from './advisor';

export type Theme = 'dark' | 'light' | 'system';
export type BaseColor = 'stone' | 'slate' | 'zinc' | 'neutral' | 'gray';

export const THEMES = ['dark', 'light', 'system'] as const;
/** spartan's base colours: the neutral greys of the page, cards and borders. */
export const BASE_COLORS = ['stone', 'slate', 'zinc', 'neutral', 'gray'] as const;
export const TABS = ['positions', 'check', 'record', 'settings', 'changes'] as const;

const THEME_KEY = 'lp-close-advisor-theme';
const BASE_KEY = 'lp-close-advisor-base';
const TAB_KEY = 'lp-close-advisor-tab';
const PRIVACY_KEY = 'lp-close-advisor-privacy';
const RAIL_KEY = 'lp-close-advisor-rail';
const CARDS_OPEN_KEY = 'lp-close-advisor-cards-open';

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, v: string): void {
  try {
    localStorage.setItem(key, v);
  } catch {
    // Storage unavailable: remembered for this session only.
  }
}

/** The saved theme ('dark' unless light or system was chosen). */
export function parseTheme(t: string | null): Theme {
  return t === 'light' || t === 'system' ? t : 'dark';
}

/** The saved base colour ('stone' unless another known one was chosen). */
export function parseBaseColor(b: string | null | undefined): BaseColor {
  return BASE_COLORS.find((c) => c === b) ?? 'stone';
}

/** The saved top tab ('positions' unless another known one was saved). */
export function parseTab(t: string | null): string {
  return t && (TABS as readonly string[]).includes(t) ? t : 'positions';
}

/**
 * The shell's remembered preferences: theme and base colour (applied to <html>), the top tab, privacy
 * mode (addresses masked, Ctrl+Shift+H toggles it) and the layout flags (Pools rail folded, cards open
 * by default). Each is kept in this browser's localStorage under the keys App always used.
 */
@Injectable({ providedIn: 'root' })
export class UiPrefsStore {
  readonly themes = THEMES;
  readonly theme = signal<Theme>(parseTheme(read(THEME_KEY)));

  readonly baseColors = BASE_COLORS;
  readonly baseColor = signal<BaseColor>(parseBaseColor(read(BASE_KEY)));

  readonly tab = signal<string>(parseTab(read(TAB_KEY)));

  /** Privacy mode (on by default): wallet and position addresses show as •••• everywhere. */
  readonly privacy = signal(read(PRIVACY_KEY) !== 'off');
  readonly walletText = (a: string) => (this.privacy() ? '••••' : short(a));

  /** The Pools column folded into a rail (from 900px wide; below that it sits above the positions). */
  readonly railFolded = signal(read(RAIL_KEY) === '1');
  /** Expand all / Collapse all, remembered: new positions open or closed to match. */
  readonly cardsOpenDefault = signal(read(CARDS_OPEN_KEY) === '1');

  constructor() {
    const destroyRef = inject(DestroyRef);
    const root = document.documentElement;
    // Theme: spartan's components key off a `dark` class on <html> (index.html sets it before first paint).
    const darkQuery = matchMedia('(prefers-color-scheme: dark)');
    const applyTheme = () => {
      const t = this.theme();
      root.classList.toggle('dark', t === 'dark' || (t === 'system' && darkQuery.matches));
    };
    effect(applyTheme);
    // Base colour: a data-base attribute on <html> picks the token set in styles.css (Stone has none).
    effect(() => {
      const b = this.baseColor();
      if (b === 'stone') root.removeAttribute('data-base');
      else root.setAttribute('data-base', b);
    });
    darkQuery.addEventListener('change', applyTheme);
    destroyRef.onDestroy(() => darkQuery.removeEventListener('change', applyTheme));
    // Ctrl+Shift+H toggles privacy mode.
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'h') {
        e.preventDefault();
        this.togglePrivacy();
      }
    };
    document.addEventListener('keydown', onKey);
    destroyRef.onDestroy(() => document.removeEventListener('keydown', onKey));
  }

  setTheme(t: Theme): void {
    this.theme.set(t);
    write(THEME_KEY, t);
  }

  setBaseColor(b: string | null | undefined): void {
    const c = parseBaseColor(b);
    this.baseColor.set(c);
    write(BASE_KEY, c);
  }

  /** Switches the top tab and remembers it (ShellNav adds the tab bar's side effects, e.g. Track record re-scores). */
  setTab(t: string): void {
    this.tab.set(t);
    write(TAB_KEY, t);
  }

  togglePrivacy(): void {
    this.privacy.update((v) => !v);
    write(PRIVACY_KEY, this.privacy() ? 'on' : 'off');
  }

  setRailFolded(v: boolean): void {
    this.railFolded.set(v);
    write(RAIL_KEY, v ? '1' : '0');
  }

  /** Remembers Expand all / Collapse all (CardsStore opens or closes the cards themselves). */
  setCardsOpenDefault(open: boolean): void {
    this.cardsOpenDefault.set(open);
    write(CARDS_OPEN_KEY, open ? '1' : '0');
  }
}
