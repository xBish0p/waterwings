import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { PositionsEmpty } from './positions-empty';
import { SettingsService } from '../settings.service';
import { PositionsRefreshService } from '../positions-refresh.service';
import { ShellNav } from '../shell/shell-nav';
import { Assessment, Verdict } from '../models';

const fakeAssessment = (n: number, verdict: Verdict, usd = 100): Assessment =>
  ({ holding: { wallet: { address: 'FakeWallet', label: 'Main', hawkfi: false }, poolAddress: 'FakePool' + n, balancesUsd: usd }, risks: [], verdict, reasons: [] }) as unknown as Assessment;

describe('PositionsEmpty', () => {
  function make(o: { list?: Assessment[]; loading?: boolean; lastRun?: Date | null; wallets?: number }) {
    const nav = { manageWallets: jasmine.createSpy('manageWallets') };
    TestBed.configureTestingModule({
      providers: [
        { provide: SettingsService, useValue: { wallets: signal(Array.from({ length: o.wallets ?? 0 }, () => ({ address: 'FakeWallet' }))) } },
        { provide: PositionsRefreshService, useValue: { assessments: signal(o.list ?? []), loading: signal(o.loading ?? false), lastRun: signal(o.lastRun ?? null) } },
        { provide: ShellNav, useValue: nav },
      ],
    });
    const f = TestBed.createComponent(PositionsEmpty);
    f.detectChanges();
    return { f, el: f.nativeElement as HTMLElement, nav };
  }

  it('says it is fetching, or that nothing is open', () => {
    let m = make({ loading: true });
    expect(m.el.textContent).toContain('Fetching positions');
    m.f.destroy();
    TestBed.resetTestingModule();
    m = make({ lastRun: new Date() });
    expect(m.el.textContent).toContain('No open positions in your wallets right now.');
    m.f.destroy();
  });

  it('explains how to start, with a link to Settings', () => {
    const { f, el, nav } = make({});
    expect(el.textContent).toContain('Every open DLMM position gets a Close, Watch or Hold verdict');
    (el.querySelector('button') as HTMLButtonElement).click();
    expect(nav.manageWallets).toHaveBeenCalledWith(true);
    f.destroy();
  });

  it('shows nothing once there are cards', () => {
    const { f, el } = make({ list: [fakeAssessment(1, 'Hold')] });
    expect(el.textContent?.trim()).toBe('');
    f.destroy();
  });
});
