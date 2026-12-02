import { TestBed } from '@angular/core/testing';
import { CheckForm } from './check-form';
import { fakeServices } from './pool-check-fakes.spec';

describe('CheckForm', () => {
  async function setup() {
    const f = fakeServices();
    TestBed.configureTestingModule({ providers: f.providers });
    const fixture = TestBed.createComponent(CheckForm);
    const el: HTMLElement = fixture.nativeElement;
    const settle = async () => {
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();
    };
    await settle();
    const button = () => [...el.querySelectorAll('button')].find((b) => b.textContent?.includes('Check pool') || b.textContent?.includes('Checking'))!;
    return { ...f, fixture, el, settle, button };
  }

  it('shows the fields and a disabled Check pool until there is an address', async () => {
    const { el, button } = await setup();
    for (const id of ['check-input', 'check-deposit', 'check-bins', 'check-shape']) expect(el.querySelector('#' + id)).withContext(id).not.toBeNull();
    expect(el.querySelector('#check-panel')).not.toBeNull();
    expect(button().disabled).toBeTrue();
    expect(el.textContent).toContain('SOL-sided below the price');
  });

  it('typing fills the service, and the service filling the form in (from App) shows in the field', async () => {
    const { el, check, settle, button } = await setup();
    const input = el.querySelector<HTMLInputElement>('#check-input')!;
    input.value = 'FakePoo1';
    input.dispatchEvent(new Event('input'));
    await settle();
    expect(check.formInput()).toBe('FakePoo1');
    expect(button().disabled).toBeFalse();
    check.formInput.set('FakePoo2');
    check.formBins.set(30);
    await settle();
    expect(input.value).toBe('FakePoo2');
    expect(el.querySelector<HTMLInputElement>('#check-bins')!.value).toBe('30');
  });

  it('Check pool runs the check; busy shows what is being checked', async () => {
    const { state, check, settle, button, el } = await setup();
    check.formInput.set('FakePoo1');
    await settle();
    button().click();
    expect(state.checked).toBe(1);
    state.checkBusy.set(true);
    state.checkingName.set('FAKE-SOL');
    await settle();
    expect(button().textContent).toContain('Checking…');
    expect(el.textContent).toContain('Checking FAKE-SOL.');
  });

  it('the message, and the token pools to pick from', async () => {
    const { state, settle, el } = await setup();
    state.checkMessage.set('No DLMM pool for that token');
    const pool = { address: 'FakePoo3', name: 'FAKE-SOL', binStep: 100, baseFeePct: 2, tvl: 10_000, volume24h: 50_000 };
    state.checkChoices.set([pool]);
    state.rankedChoices.set([{ pool, status: 'ok', badge: 'best', yieldPctDay: 12.3 }]);
    await settle();
    expect(el.textContent).toContain('No DLMM pool for that token');
    expect(el.textContent).toContain('Best by the numbers');
    const pick = [...el.querySelectorAll('button')].find((b) => b.textContent?.includes('12.3% a day'))!;
    pick.click();
    expect(state.picked).toEqual(['FakePoo3']);
  });

  it('rings the panel when App reveals it', async () => {
    const { fixture, settle, el } = await setup();
    fixture.componentRef.setInput('revealed', 'check-panel');
    await settle();
    expect(el.querySelector('#check-panel')!.classList).toContain('ring-2');
  });
});
