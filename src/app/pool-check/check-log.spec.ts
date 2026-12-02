import { TestBed } from '@angular/core/testing';
import { DeferBlockBehavior, DeferBlockState } from '@angular/core/testing';
import { CheckLog } from './check-log';
import { POOL, fakeCheck, fakeServices } from './pool-check-fakes.spec';

describe('CheckLog', () => {
  async function setup() {
    const f = fakeServices();
    TestBed.configureTestingModule({ providers: f.providers, deferBlockBehavior: DeferBlockBehavior.Manual });
    const fixture = TestBed.createComponent(CheckLog);
    const el: HTMLElement = fixture.nativeElement;
    const settle = async () => {
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();
    };
    await settle();
    return { ...f, fixture, el, settle };
  }

  it('hidden until a token is shown', async () => {
    const { el } = await setup();
    expect(el.querySelector('[aria-label="Check log"]')).toBeNull();
  });

  it('a row per check; a saved one opens to its result, an older one to what was kept', async () => {
    const { state, el, settle, fixture } = await setup();
    state.logFor.set({ pool: POOL });
    state.checkLogRows.set([fakeCheck('c1', Date.now() - 60_000, true), fakeCheck('c2', Date.now() - 120_000, false)]);
    await settle();
    expect(el.querySelector('h2')!.textContent?.trim()).toBe('Check log · 2');
    const rows = el.querySelectorAll<HTMLButtonElement>('li > button');
    expect(rows.length).toBe(2);
    expect(rows[0].textContent).toContain('5m ago');
    expect(rows[0].textContent).toContain('20m ✓');
    rows[0].click();
    rows[1].click();
    await settle();
    expect(state.toggled).toEqual(['c1', 'c2']);
    expect(el.textContent).toContain("Older check: the full result wasn't saved.");
    // The saved result loads when it comes into view.
    const blocks = await fixture.getDeferBlocks();
    expect(blocks.length).toBe(1);
    await blocks[0].render(DeferBlockState.Complete);
    expect(el.textContent).toContain('Not live.');
    expect(el.querySelector('app-check-result h2')!.textContent).toBe('FAKE-SOL');
  });

  it('rings the row App reveals', async () => {
    const { state, settle, fixture, el } = await setup();
    state.logFor.set({ pool: POOL });
    state.checkLogRows.set([fakeCheck('c1', Date.now(), true)]);
    fixture.componentRef.setInput('revealed', 'log-c1');
    await settle();
    expect(el.querySelector('#log-c1')!.classList).toContain('ring-2');
  });
});
