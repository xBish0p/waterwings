import { TestBed } from '@angular/core/testing';
import { ApiUsage } from './api-usage';
import { headings, provideFakes } from './settings-fakes.spec';

const counts = (sent: number) => ({ sent, cached: 0, limited: 0, failed: 0 });

describe('ApiUsage', () => {
  it('says "No calls yet." when empty, and lists sources that open to their purposes', () => {
    const f = provideFakes();
    const fixture = TestBed.createComponent(ApiUsage);
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    expect(headings(el)).toEqual(['API usage']);
    expect(el.textContent).toContain('No calls yet.');
    expect(el.textContent).toContain('in the last hour');
    f.usage.usageRows.set([{ source: 'Meteora', hour: counts(5), all: counts(9), purposes: [{ purpose: 'Pool data', hour: counts(5), all: counts(9) }] }]);
    f.usage.gtServer.set({ sent: 1, cached: 2, limited: 0 });
    fixture.detectChanges();
    expect(el.textContent).toContain('▸ Meteora');
    expect(el.textContent).not.toContain('Pool data');
    expect(el.textContent).toContain('GeckoTerminal through the journal server');
    el.querySelector<HTMLTableRowElement>('tr[aria-expanded]')!.click();
    expect(f.usage.toggleUsage).toHaveBeenCalledWith('Meteora');
    f.usage.usageOpen.set(new Set(['Meteora']));
    fixture.detectChanges();
    expect(el.textContent).toContain('Pool data');
  });
});
