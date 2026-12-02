import { TestBed } from '@angular/core/testing';
import { StopTest } from './stop-test';
import { headings, provideFakes } from './settings-fakes.spec';

describe('StopTest', () => {
  it('shows nothing without closed holdings, and five stops with yours in bold once there are some', () => {
    const f = provideFakes();
    const fixture = TestBed.createComponent(StopTest);
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.textContent?.trim()).toBe('');
    f.settings.thresholds.update((t) => ({ ...t, personalStopPct: 5 }));
    f.personal.all.set({ holdings: [{ pool: 'p', pair: 'A-SOL', open: 1, close: 2, positions: 1, capitalSol: 1, netSol: -0.1, netPct: -10, path: [[2, -10]] }], poolCreated: new Map() });
    fixture.detectChanges();
    expect(headings(el)).toEqual(['Your stop, tested on your history']);
    const rows = el.querySelectorAll('tbody tr');
    expect(rows.length).toBe(5);
    expect(rows[1].classList).toContain('font-semibold');
    expect(rows[1].textContent).toContain('←');
    expect(el.textContent).toContain('1 closed holdings');
  });
});
