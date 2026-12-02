import { TestBed } from '@angular/core/testing';
import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { HlmTabsImports } from '@spartan-ng/helm/tabs';
import { AppHeader } from './app-header';
import { SettingsService } from '../settings.service';
import { RhythmService } from '../rhythm.service';
import { ChangesService } from '../changes/changes.service';
import { UsageStore } from '../usage.store';
import { AlertsStore } from '../alerts.store';
import { UiPrefsStore } from '../ui-prefs.store';
import { PositionsStore } from '../positions.store';
import { PositionsRefreshService } from '../positions-refresh.service';
import { ChecksFeedStore } from '../checks-feed.store';

@Component({
  imports: [HlmTabsImports, AppHeader],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<hlm-tabs tab="positions"><app-header (openSearch)="searches.set(searches() + 1)" /></hlm-tabs>`,
})
class Host {
  readonly searches = signal(0);
}

describe('AppHeader', () => {
  function make(o: { changes?: number; unread?: number; limit?: string; privacy?: boolean; wallets?: number; lastRun?: Date } = {}) {
    const fakes = {
      settings: { wallets: signal(Array.from({ length: o.wallets ?? 1 }, (_, i) => ({ address: 'FakeWallet' + i }))) },
      rhythm: { rhythm: signal(undefined), error: signal('') },
      changes: { list: signal(Array.from({ length: o.changes ?? 0 }, () => ({}))), unread: signal(Array.from({ length: o.unread ?? 0 }, () => ({}))) },
      usage: { limitNote: () => o.limit },
      alerts: { alertsOn: () => true, enableAlerts: jasmine.createSpy('enableAlerts') },
      ui: { privacy: signal(o.privacy ?? true), togglePrivacy: jasmine.createSpy('togglePrivacy') },
      positions: { clock: signal(Date.UTC(2026, 11, 1, 14, 30)) },
      refresh: { loading: signal(false), lastRun: signal(o.lastRun ?? null), analyze: jasmine.createSpy('analyze') },
      feed: { clockTime: () => '14:30' },
    };
    TestBed.configureTestingModule({
      providers: [
        { provide: SettingsService, useValue: fakes.settings },
        { provide: RhythmService, useValue: fakes.rhythm },
        { provide: ChangesService, useValue: fakes.changes },
        { provide: UsageStore, useValue: fakes.usage },
        { provide: AlertsStore, useValue: fakes.alerts },
        { provide: UiPrefsStore, useValue: fakes.ui },
        { provide: PositionsStore, useValue: fakes.positions },
        { provide: PositionsRefreshService, useValue: fakes.refresh },
        { provide: ChecksFeedStore, useValue: fakes.feed },
      ],
    });
    const f = TestBed.createComponent(Host);
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    const button = (text: string) => [...el.querySelectorAll('button')].find((b) => b.textContent?.includes(text)) as HTMLButtonElement;
    return { f, el, fakes, button };
  }

  it('shows the title, the five tabs and Check now', () => {
    const { f, el, button } = make();
    expect(el.querySelector('header strong')?.textContent).toBe('LP Close Advisor');
    expect([...el.querySelectorAll('[role=tab]')].map((t) => t.textContent?.trim())).toEqual(['Positions', 'Pool check', 'Track record', 'Settings', 'Changes']);
    expect(button('Check now')).toBeTruthy();
    expect(el.querySelector('[role=tab]:last-child span')).toBeNull();
    f.destroy();
  });

  it('opens the pool search, checks now, and toggles privacy', () => {
    const { f, el, fakes, button } = make();
    button('Check pool').click();
    expect(f.componentInstance.searches()).toBe(1);
    button('Check now').click();
    expect(fakes.refresh.analyze).toHaveBeenCalled();
    (el.querySelector('button[aria-label="Show addresses"]') as HTMLButtonElement).click();
    expect(fakes.ui.togglePrivacy).toHaveBeenCalled();
    f.destroy();
  });

  it('counts the changes on their tab (amber while some are new), the rate-limit dot and the time of the last check', () => {
    const { f, el, button } = make({ changes: 2, unread: 1, limit: 'GeckoTerminal paused', lastRun: new Date() });
    const tab = [...el.querySelectorAll('[role=tab]')].find((t) => t.textContent?.includes('Changes')) as HTMLElement;
    expect(tab.textContent?.replace(/\s+/g, '')).toBe('Changes2');
    expect(tab.title).toBe('2 changes from Claude waiting, 1 new');
    expect(tab.querySelector('span')!.className).toContain('text-watch');
    expect(el.querySelector('[role=img]')?.getAttribute('aria-label')).toBe('GeckoTerminal paused');
    expect(button('Check now').textContent).toContain('· 14:30');
    f.destroy();
  });

  it('a seen count is grey', () => {
    const { f, el } = make({ changes: 1 });
    const tab = [...el.querySelectorAll('[role=tab]')].find((t) => t.textContent?.includes('Changes')) as HTMLElement;
    expect(tab.querySelector('span')!.className).toContain('bg-secondary');
    f.destroy();
  });

  it("can't check with no wallets", () => {
    const { f, button } = make({ wallets: 0 });
    expect(button('Check now').disabled).toBeTrue();
    f.destroy();
  });
});
