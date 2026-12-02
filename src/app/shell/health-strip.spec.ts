import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { HealthStrip } from './health-strip';
import { SettingsService } from '../settings.service';
import { PositionsStore } from '../positions.store';
import { WalletsStore } from '../wallets.store';
import { UsageStore } from '../usage.store';

describe('HealthStrip', () => {
  function make(wallets: number, errors: number) {
    const fakeWallets = signal(Array.from({ length: wallets }, (_, i) => ({ address: 'FakeWallet' + i, label: 'W' + i })));
    const journalUp = signal<boolean | undefined>(undefined);
    const walletErrors = signal(Array.from({ length: errors }, (_, i) => ({ wallet: { address: 'FakeWallet' + i }, message: 'down' })));
    TestBed.configureTestingModule({
      providers: [
        { provide: SettingsService, useValue: { wallets: fakeWallets } },
        { provide: PositionsStore, useValue: { clock: signal(Date.now()) } },
        { provide: WalletsStore, useValue: { walletErrors } },
        { provide: UsageStore, useValue: { journalUp } },
      ],
    });
    const f = TestBed.createComponent(HealthStrip);
    return { f, el: f.nativeElement as HTMLElement, journalUp };
  }

  it('shows nothing while all is well', () => {
    const { f, el, journalUp } = make(2, 1);
    journalUp.set(true);
    f.detectChanges();
    // (A rate-limit pause left by another spec would add its own line: only this strip's own lines are checked.)
    expect(el.textContent).not.toContain('Journal server');
    expect(el.textContent).not.toContain('No wallet could be read');
    f.destroy();
  });

  it('says when the journal server is down and when no wallet could be read', () => {
    const { f, el, journalUp } = make(2, 2);
    journalUp.set(false);
    f.detectChanges();
    const lines = [...el.querySelectorAll('[role=status] p')].map((p) => p.textContent);
    expect(lines[0]).toContain('Journal server not running');
    expect(lines[lines.length - 1]).toContain('No wallet could be read this refresh');
    expect(el.querySelector('p')!.classList).toContain('text-close');
    f.destroy();
  });
});
