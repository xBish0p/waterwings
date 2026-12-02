import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { KnownLpsService } from '../known-lps/known-lps.service';
import { SettingsTab } from './settings-tab';
import { headings, provideFakes } from './settings-fakes.spec';

describe('SettingsTab', () => {
  it('has every section, in order (Changes has its own tab now)', async () => {
    provideFakes();
    TestBed.configureTestingModule({
      providers: [
        { provide: KnownLpsService, useValue: { listed: signal([]), addListed: () => undefined, removeListed: () => undefined } },
      ],
    });
    const fixture = TestBed.createComponent(SettingsTab);
    fixture.detectChanges();
    await fixture.whenStable();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('app-changes-panel')).toBeNull();
    expect(el.querySelector('#wallets-settings app-wallets-settings')).not.toBeNull();
    expect(el.querySelector('#wallets-settings app-known-lps-settings')).not.toBeNull();
    expect(el.querySelector('#wallets-settings app-watched-wallets')).not.toBeNull();
    expect(headings(el).filter((h) => ['Appearance', 'Alert sounds', 'Wallets', 'Watched wallets', 'Data keys', 'API usage'].includes(h))).toEqual(['Appearance', 'Alert sounds', 'Wallets', 'Watched wallets', 'Data keys', 'API usage']);
    expect(el.querySelectorAll('details').length).toBe(5);
  });
});
