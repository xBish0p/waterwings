import { TestBed } from '@angular/core/testing';
import { DataKeys } from './data-keys';
import { headings, provideFakes } from './settings-fakes.spec';

describe('DataKeys', () => {
  async function setup() {
    const f = provideFakes();
    const fixture = TestBed.createComponent(DataKeys);
    fixture.detectChanges();
    await fixture.whenStable();
    return { f, fixture, el: fixture.nativeElement as HTMLElement };
  }

  it('shows the four keys masked, the budgets and the use this session', async () => {
    const { el } = await setup();
    expect(headings(el)).toEqual(['Data keys']);
    for (const id of ['data-st', 'data-jup', 'data-gmgn', 'data-rpc']) expect(el.querySelector(`#${id}`)?.className).withContext(id).toContain('[-webkit-text-security:disc]');
    expect(el.querySelector('#rpc-budget')).not.toBeNull();
    expect(el.textContent).toContain('Used 4 credits this session, 12 since 1 Dec');
    expect(el.textContent).toContain('pauses at 80%');
    expect(el.textContent).toContain('GMGN used 2 calls.');
    expect(el.textContent).toContain('Helius used 10 credits (2 calls)');
  });

  it('Show reveals the keys; a typed key is trimmed and clears the risk cache; a budget re-scores', async () => {
    const { f, fixture, el } = await setup();
    el.querySelector<HTMLButtonElement>('button[aria-pressed]')!.click();
    fixture.detectChanges();
    expect(el.querySelector('#data-st')?.className).not.toContain('[-webkit-text-security:disc]');
    const key = el.querySelector<HTMLInputElement>('#data-jup')!;
    key.value = ' abc ';
    key.dispatchEvent(new Event('input'));
    expect(f.settings.keys().jupiter).toBe('abc');
    expect(f.tokenRisk.clearCache).toHaveBeenCalled();
    const budget = el.querySelector<HTMLInputElement>('#st-budget')!;
    budget.value = '900';
    budget.dispatchEvent(new Event('input'));
    expect(f.settings.thresholds().stBudget).toBe(900);
    expect(f.refresh.reassess).toHaveBeenCalled();
  });
});
