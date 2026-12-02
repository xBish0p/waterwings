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

  it('the live result: header, calls, figures, signals and every details section', async () => {
    const { el, summaries } = await setup();
    expect(el.querySelector('h2')!.textContent).toBe('FAKE-SOL');
    expect(el.textContent).toContain('100 bin · 2% fee');
    expect(el.textContent).not.toContain('Not live.');
    expect(el.querySelector('app-known-lps-line')).not.toBeNull();
    expect(el.textContent).toContain('All data in');
    expect(el.textContent).toContain('Quick · 20 min');
    expect(el.textContent).toContain('Hold · 1–4 h');
    expect(el.textContent).toContain('+1.5% likely in 20m');
    expect(el.textContent).toContain('Open pool on Meteora');
    expect(el.textContent).toContain('Expected hold');
    expect(el.textContent).toContain('yours: Spot');
    expect(el.textContent).toContain('Signals');
    expect(el.textContent).toContain('No holder cluster');
    const s = summaries();
    expect(s).toContain('All reasons (1)');
    expect(s.some((x) => x.startsWith('Compare shapes · Curve nets more here'))).toBeTrue();
    expect(s.some((x) => x.startsWith('Range and HawkFi plan · best 60 bins'))).toBeTrue();
    expect(s.some((x) => x.startsWith('Recovery outlook'))).toBeTrue();
    expect(s).toContain('Token risk and pool');
    // The details sections stay direct children of the divided box.
    const box = el.querySelector('.divide-y')!;
    expect([...box.children].map((c) => c.tagName)).toEqual(['DETAILS', 'DETAILS', 'DETAILS', 'DETAILS', 'DETAILS']);
    expect(el.textContent).toContain('For HawkFi:');
    expect(el.textContent).toContain('RugCheck 12/100.');
    expect(el.textContent).not.toContain('FakeMint');
  });

  it('a saved copy: dashed, as saved, no live-only parts', async () => {
    const { el } = await setup(Date.now() - 5 * 60_000);
    expect(el.querySelector('section')!.classList).toContain('border-dashed');
    expect(el.textContent).toContain('Not live.');
    expect(el.querySelector('app-known-lps-line')).toBeNull();
    expect(el.textContent).not.toContain('All data in');
  });

  it('an older result with one call and no plan', async () => {
    const { el, summaries } = await setup(undefined, { calls: undefined, sided: undefined, shapes: undefined, widths: undefined, sidedNote: 'Only 10 minutes of price history' });
    expect(el.textContent).toContain('Only 10 minutes of price history');
    expect(el.textContent).not.toContain('Quick · 20 min');
    expect(summaries().some((x) => x.startsWith('Range and HawkFi plan'))).toBeFalse();
  });
});
