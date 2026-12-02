import { TestBed } from '@angular/core/testing';
import { CheckResult } from './check-result';
import { fakeResult, fakeServices } from './pool-check-fakes.spec';

describe('CheckResult', () => {
  async function setup(savedAt?: number, extra: Record<string, unknown> = {}) {
    const f = fakeServices();
    TestBed.configureTestingModule({ providers: f.providers });
    const fixture = TestBed.createComponent(CheckResult);
    fixture.componentRef.setInput('result', fakeResult(extra));
    if (savedAt !== undefined) fixture.componentRef.setInput('savedAt', savedAt);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    const summaries = () => [...el.querySelectorAll('summary')].map((s) => (s.textContent ?? '').replace(/\s+/g, ' ').trim());
    return { ...f, fixture, el, summaries };
  }

  it('the live result: header, the call and five checks, setup, longer hold, expanders and the signals footer', async () => {
    const { el, summaries, fixture } = await setup();
    expect(el.querySelector('h2')!.textContent).toBe('FAKE-SOL');
    expect(el.textContent).toContain('100 bin · 2% fee');
    expect(el.textContent).not.toContain('Not live.');
    expect(el.textContent).toContain('All data in');
    // The call: one 10-30 min call (the Quick call) with its confidence.
    expect(el.textContent).toContain('Open');
    expect(el.textContent).toContain('10-30 min hold');
    expect(el.textContent).toContain('confidence');
    expect(el.textContent).not.toContain('Quick · 20 min');
    // Five checks, always in this order.
    const areas = [...el.querySelectorAll('app-result-verdict li > button')].map((b) => b.querySelectorAll('span')[1].textContent!.trim());
    expect(areas).toEqual(['Volume', 'Price', 'Holders', 'Other LPs', 'Fee edge']);
    // Click a check for its numbers.
    const fee = [...el.querySelectorAll<HTMLButtonElement>('app-result-verdict li > button')][4];
    fee.click();
    fixture.detectChanges();
    expect(fee.getAttribute('aria-expanded')).toBe('true');
    expect(el.textContent).toContain('Best reasonable gain in 20 min: +1.5%');
    // Open: the setup is shown, with the HawkFi and Meteora buttons.
    expect(el.querySelector('section[aria-label="Setup for a 10-30 min hold"]')).not.toBeNull();
    expect(el.textContent).toContain('Open on HawkFi');
    expect(el.textContent).toContain('Open on Meteora');
    expect(el.textContent).toContain('Expected hold');
    expect(el.textContent).toContain('Longer hold 1-4h');
    expect(el.textContent).toContain('60% chance of profit');
    const s = summaries();
    expect(s.some((x) => x.startsWith('Other LPs'))).toBeTrue();
    expect(s.some((x) => x.startsWith('Pool details'))).toBeTrue();
    expect(s.some((x) => x.startsWith('Compare shapes · Curve nets more here'))).toBeTrue();
    expect(s.some((x) => x.startsWith('Range and HawkFi plan · best 60 bins'))).toBeTrue();
    expect(s).toContain('Token risk and pool');
    expect(s.some((x) => x.startsWith('All reasons') || x.startsWith('Recovery outlook'))).toBeFalse();
    // Signals: the always-visible footer, last in the card.
    const footer = el.querySelector('app-result-signals footer')!;
    expect(footer.textContent).toContain('No holder cluster');
    expect(el.querySelector('section')!.lastElementChild!.tagName).toBe('APP-RESULT-SIGNALS');
    expect(el.textContent).toContain('RugCheck 12/100.');
    expect(el.textContent).not.toContain('FakeMint');
  });

  it("not Open: the setup folds away as 'Setup if you open anyway'", async () => {
    const { el, summaries } = await setup(undefined, { calls: { quick: { call: 'Skip', reasons: [], gainPct: 0.5 }, hold: { call: 'Skip', reasons: [], pProfit: 0.3 } } });
    expect(el.textContent).toContain("Don't open");
    expect(el.querySelector('section[aria-label="Setup for a 10-30 min hold"]')).toBeNull();
    expect(summaries().some((x) => x.startsWith('Setup if you open anyway'))).toBeTrue();
  });

  it('rug risk sits by the call, shown only', async () => {
    const { el } = await setup(undefined, { rug: { level: 'High', reasons: ['LP unlocked'], unlockedPct: 80 } });
    const verdict = el.querySelector('app-result-verdict')!;
    expect(verdict.textContent).toContain('Rug risk High · 80% of LP unlocked (shown only, not part of the call)');
    expect(el.querySelector('app-result-signals footer')!.textContent).not.toContain('Rug risk');
  });

  it('a saved copy: dashed, as saved, no live-only parts', async () => {
    const { el } = await setup(Date.now() - 5 * 60_000);
    expect(el.textContent).toContain('Not saved with this check');
    expect(el.querySelector('section')!.classList).toContain('border-dashed');
    expect(el.textContent).toContain('Not live.');
    expect(el.querySelector('app-known-lps-line')).toBeNull();
    expect(el.textContent).not.toContain('All data in');
  });

  it('an older result with one call and no plan', async () => {
    const { el, summaries } = await setup(undefined, { calls: undefined, sided: undefined, shapes: undefined, widths: undefined, sidedNote: 'Only 10 minutes of price history' });
    expect(el.textContent).toContain('Only 10 minutes of price history');
    expect(el.textContent).toContain('Open');
    expect(el.textContent).not.toContain('Longer hold 1-4h');
    expect(summaries().some((x) => x.startsWith('Range and HawkFi plan'))).toBeFalse();
  });
});
