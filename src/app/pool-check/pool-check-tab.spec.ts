import { TestBed } from '@angular/core/testing';
import { DeferBlockBehavior, DeferBlockState } from '@angular/core/testing';
import { PoolCheckTab } from './pool-check-tab';
import { CheckActions } from '../check-actions.service';
import { POOL, fakeCheck, fakeResult, fakeServices } from './pool-check-fakes.spec';

describe('PoolCheckTab', () => {
  async function setup() {
    const f = fakeServices();
    TestBed.configureTestingModule({ providers: f.providers, deferBlockBehavior: DeferBlockBehavior.Manual });
    const fixture = TestBed.createComponent(PoolCheckTab);
    const el: HTMLElement = fixture.nativeElement;
    const settle = async () => {
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();
    };
    await settle();
    return { ...f, fixture, el, settle };
  }

  it('the form; the live result (its code loaded lazily, no placeholder card) and the log under it', async () => {
    const { state, el, settle, fixture } = await setup();
    expect(el.querySelector('#check-input')).not.toBeNull();
    expect(el.querySelector('app-check-result')).toBeNull();
    state.checkResult.set(fakeResult());
    state.logFor.set({ pool: POOL });
    state.checkLogRows.set([fakeCheck('c1', Date.now(), true)]);
    await settle();
    // No placeholder card while it loads (as before the split: nothing shows until the result).
    expect(el.querySelector('section[aria-busy="true"]')).toBeNull();
    const [live] = await fixture.getDeferBlocks();
    await live.render(DeferBlockState.Complete);
    expect(el.querySelector('app-check-result h2')!.textContent).toBe('FAKE-SOL');
    expect(el.querySelector('[aria-label="Check log"]')).not.toBeNull();
    // Order as before: form, result, log.
    const order = [...el.querySelectorAll('#check-panel, app-check-result, [aria-label="Check log"]')].map((n) => n.id || n.tagName.toLowerCase() || '');
    expect(order[0]).toBe('check-panel');
    expect(order[1]).toBe('app-check-result');
  });

  it('passes the revealed element to the form', async () => {
    const { settle, el } = await setup();
    TestBed.inject(CheckActions).revealed.set('check-panel');
    await settle();
    expect(el.querySelector('#check-panel')!.classList).toContain('ring-hold');
  });
});
