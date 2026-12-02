import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { QuickCheck } from './quick-check';
import { PoolCheckService, QuickView } from '../pool-check.service';
import { ChecksFeedStore } from '../checks-feed.store';
import { CheckActions } from '../check-actions.service';
import { CheckCardService } from '../check-card.service';

describe('QuickCheck', () => {
  const view = signal<QuickView | undefined>(undefined);
  let checked: string[];
  /** The Pool check, faked: only what the box reads. */
  const check = () => ({
    quickView: view,
    checkResult: signal({}),
    checkBusy: signal(false),
    checkMessage: signal(''),
    checkChoices: signal([]),
    rankedChoices: signal([]),
    pickedPool: signal(''),
    quickCheck: async (a: string) => {
      checked.push(a);
      view.set({ name: 'NEWTKN-SOL', pool: 'P', binStep: 100, quick: { call: 'Open' }, hold: { call: 'Wait' }, warnings: [], filling: false });
    },
    pickPool: async () => undefined,
    openFullCheck: () => undefined,
  });
  /** The Pools feed and the check opener, faked. */
  const feed = () => ({
    missedOpens: signal([]),
    feedRows: signal([]),
    callText: () => ({ text: 'Wait', tone: 'watch' }),
    shortAge: () => '1h',
  });
  const actions = () => ({ openCheck: () => undefined });

  beforeEach(() => {
    checked = [];
    view.set(undefined);
    TestBed.configureTestingModule({ providers: [{ provide: ChecksFeedStore, useFactory: feed }, { provide: CheckActions, useFactory: actions }, { provide: PoolCheckService, useFactory: check }, { provide: CheckCardService, useValue: { card: () => ({ call: 'Go', word: 'Open', summary: 'Volume is strong.', confidence: { level: 'High', steps: 4, basis: 'test' } }) } }] });
  });

  async function setup() {
    const fixture = TestBed.createComponent(QuickCheck);
    fixture.detectChanges();
    await fixture.whenStable();
    const el: HTMLElement = fixture.nativeElement;
    const key = async (init: KeyboardEventInit, target: EventTarget = document) => {
      target.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }));
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();
    };
    return { fixture, el, key };
  }

  it('opens from anywhere with / or Ctrl+K, not while typing in a field, and closes with Esc', async () => {
    const { el, key, fixture } = await setup();
    const field = document.createElement('input');
    document.body.appendChild(field);
    await key({ key: '/' }, field);
    expect(el.querySelector('[role="dialog"]')).toBeNull();
    await key({ key: '/' });
    expect(el.querySelector('[role="dialog"]')).not.toBeNull();
    await key({ key: 'Escape' });
    expect(el.querySelector('[role="dialog"]')).toBeNull();
    await key({ key: 'k', ctrlKey: true });
    expect(el.querySelector('[role="dialog"]')).not.toBeNull();
    field.remove();
    fixture.destroy();
  });

  it('pasting an address checks it at once', async () => {
    const { el, key, fixture } = await setup();
    await key({ key: '/' });
    const input = el.querySelector<HTMLInputElement>('input[aria-label="Pool or token address"]')!;
    const data = new DataTransfer();
    data.setData('text', 'So11111111111111111111111111111111111111112');
    input.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    await fixture.whenStable();
    fixture.detectChanges();
    expect(checked).toEqual(['So11111111111111111111111111111111111111112']);
    expect(el.textContent).toContain('NEWTKN-SOL');
    fixture.destroy();
  });

  it('a paste that is not an address is just pasted, and Enter right after a paste does not check twice', async () => {
    let finish!: () => void;
    const { el, key, fixture } = await setup();
    const h = TestBed.inject(PoolCheckService);
    h.quickCheck = (a: string) => (checked.push(a), new Promise<void>((ok) => (finish = ok)));
    await key({ key: '/' });
    const input = el.querySelector<HTMLInputElement>('input[aria-label="Pool or token address"]')!;
    const paste = (text: string) => {
      const data = new DataTransfer();
      data.setData('text', text);
      const ev = new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true });
      input.dispatchEvent(ev);
      return ev;
    };
    expect(paste('hello').defaultPrevented).toBeFalse();
    expect(checked).toEqual([]);
    paste('So11111111111111111111111111111111111111112');
    fixture.detectChanges();
    el.querySelector('form')!.dispatchEvent(new Event('submit'));
    expect(checked.length).toBe(1);
    finish();
    fixture.destroy();
  });

  it('runs the Pool check on Enter and shows the result in the same box', async () => {
    const { el, key, fixture } = await setup();
    await key({ key: '/' });
    const input = el.querySelector<HTMLInputElement>('input[aria-label="Pool or token address"]')!;
    input.value = 'So11111111111111111111111111111111111111112';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    el.querySelector('form')!.dispatchEvent(new Event('submit'));
    await fixture.whenStable();
    fixture.detectChanges();
    expect(checked).toEqual(['So11111111111111111111111111111111111111112']);
    expect(el.textContent).toContain('NEWTKN-SOL');
    // The compact card: the 10-30 min call, its confidence and the summary sentence.
    expect(el.textContent).toContain('Open');
    expect(el.textContent).toContain('10-30 min hold');
    expect(el.textContent).toContain('High confidence');
    expect(el.textContent).toContain('Volume is strong.');
    expect(el.textContent).not.toContain('Quick · 20 min');
    expect(el.textContent).toContain('Check another');
    fixture.destroy();
  });
});
