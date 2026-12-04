import { TestBed } from '@angular/core/testing';
import { HistoryRowItem } from './history-row';
import { HistoryRow } from '../history.store';
import { UiPrefsStore } from '../ui-prefs.store';
import { CheckActions } from '../check-actions.service';

// Made-up address and tokens.
const ADDR = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijk';
const alert: HistoryRow = { type: 'alert', id: 'ting:1', t: Date.now(), source: 'ting', name: 'TOK (TOK)', text: `TOK (TOK)\nFees 12 SOL\n${ADDR}`, fields: { feesSol: 12 } };
const check: HistoryRow = { type: 'check', id: 'pool-check:PoolX:1', t: Date.now(), source: 'call', name: 'TOK-SOL', pool: 'PoolX', mint: 'MintX', quick: 'Go', hold: 'Skip', label: 'Likely', score: 70, reasons: ['Volume up.'], plan: { depositSol: 1, bins: 69, shape: 'Spot', binStep: 100 }, marks: { m30: { netPct: 0.5 }, h4: { netPct: -2.25 } }, quickMark: '✓', holdMark: '✓' };

describe('HistoryRowItem', () => {
  function make(row: HistoryRow) {
    const fixture = TestBed.createComponent(HistoryRowItem);
    fixture.componentRef.setInput('row', row);
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    return { fixture, el, open: () => (el.querySelector<HTMLButtonElement>('button[aria-expanded]')!.click(), fixture.detectChanges()) };
  }

  it('an alert opens to its full text, with addresses masked in privacy mode', () => {
    const prefs = TestBed.inject(UiPrefsStore);
    const { el, open, fixture } = make(alert);
    expect(el.textContent).toContain('fees 12 SOL');
    open();
    if (!prefs.privacy()) prefs.togglePrivacy();
    fixture.detectChanges();
    expect(el.querySelector('pre')!.textContent).toContain('••••');
    expect(el.textContent).not.toContain(ADDR);
    prefs.togglePrivacy();
    fixture.detectChanges();
    expect(el.querySelector('pre')!.textContent).toContain(ADDR);
  });

  it('a check shows both calls, their marks and net at 4 h; opened, its plan and the button that opens it', () => {
    const { el, open } = make(check);
    expect(el.textContent).toContain('Quick Open ✓');
    expect(el.textContent).toContain("Hold Don't open ✓");
    expect(el.textContent).toContain('−2.3%');
    open();
    expect(el.textContent).toContain('Check started by an LP Army call');
    expect(el.textContent).toContain('Plan: 1 SOL · 69 bins · Spot · bin step 100');
    expect(el.textContent).toContain('30 min +0.5% · 4 h −2.3% · 24 h –');
    const spy = spyOn(TestBed.inject(CheckActions), 'openCheck');
    [...el.querySelectorAll('button')].find((b) => b.textContent?.includes('Open this check'))!.click();
    expect(spy).toHaveBeenCalledWith({ id: check.id, pool: 'PoolX', mint: 'MintX', plan: check.plan });
  });
});
