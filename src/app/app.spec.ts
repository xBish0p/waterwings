import { TestBed } from '@angular/core/testing';
import { App } from './app';

describe('App shell', () => {
  beforeEach(() => {
    // No network in tests: every request answers with an empty list.
    spyOn(window, 'fetch').and.callFake((async () => new Response('[]', { status: 200 })) as typeof fetch);
  });

  it('switches between all top tabs without errors', async () => {
    const errors: string[] = [];
    spyOn(console, 'error').and.callFake((...a: unknown[]) => errors.push(a.map(String).join(' ')));
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    await fixture.whenStable();
    const el: HTMLElement = fixture.nativeElement;
    const tabs = [...el.querySelectorAll<HTMLButtonElement>('[role=tab]')];
    expect(tabs.map((t) => t.textContent?.trim())).toEqual(['Positions', 'Pool check', 'Track record', 'Settings']);
    for (const t of [...tabs.slice(1), tabs[0]]) {
      t.click();
      fixture.detectChanges();
      await fixture.whenStable();
      expect(t.getAttribute('aria-selected')).toBe('true');
      expect(tabs.filter((x) => x.getAttribute('aria-selected') === 'true').length).toBe(1);
    }
    expect(errors).toEqual([]);
    fixture.destroy();
  });

});

describe('Pools card actions (clicks)', () => {
  const POOL = 'P1111111111111111111111111111111111111111';
  const check = (id: string, t: number) => ({ id, kind: 'check', t, key: POOL, pool: POOL, symbol: 'ABC-SOL', mint: undefined, verdict: 'Caution', calls: { quick: 'Caution', hold: 'Caution' }, plan: { depositSol: 1, bins: 60, shape: 'Spot', binStep: 100 } });

  beforeEach(() => {
    spyOn(window, 'fetch').and.callFake((async () => new Response('[]', { status: 200 })) as typeof fetch);
    localStorage.removeItem('lp-close-advisor-checks');
  });

  async function setup() {
    const fixture = TestBed.createComponent(App);
    const app = fixture.componentInstance as any;
    app.journal.predictions.set([check('c1', Date.now() - 60_000), check('c2', Date.now() - 120_000)]);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    const btn = (label: string) => [...el.querySelectorAll<HTMLButtonElement>('button')].filter((b) => b.getAttribute('aria-label') === label);
    const click = async (b: HTMLElement) => {
      b.click();
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();
    };
    return { fixture, app, el, btn, click };
  }

  const textBtn = (el: HTMLElement, t: string) => [...el.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim().startsWith(t))!;

  it('one row per token: the newest check leads, with a count per source', async () => {
    const { app, el, fixture } = await setup();
    expect(app.feedRows().length).toBe(1);
    expect(app.feedRows()[0].latest.id).toBe('c1');
    expect(app.feedRows()[0].n).toBe(2);
    // Two checks you ran yourself: one source, counted.
    expect(el.textContent).toContain('↻ 2');
    fixture.destroy();
  });

  it('click the row: switches to Pool check with that check open in the log', async () => {
    const { el, click, app, fixture } = await setup();
    const row = [...el.querySelectorAll<HTMLButtonElement>('button')].find((b) => (b.title ?? '').includes('Click to open this check'))!;
    await click(row);
    expect(app.tab()).toBe('check');
    expect(app.logOpen().has('c1')).toBeTrue();
    expect(app.revealed()).toBe('log-c1');
    fixture.destroy();
  });

  it('remove (in the opened row): only that check goes, with Undo that brings it back', async () => {
    const { btn, click, el, app, fixture } = await setup();
    await click(btn('Details for ABC-SOL')[0]);
    await click(textBtn(el, 'Remove'));
    expect(app.feedRows().map((r: any) => r.latest.id)).toEqual(['c2']);
    await click(textBtn(el, 'Undo'));
    expect(app.feedRows()[0].n).toBe(2);
    fixture.destroy();
  });

  it('re-check (in the opened row): your own check, on the Pool check tab, panel brought into view', async () => {
    const { btn, click, el, app, fixture } = await setup();
    await click(btn('Details for ABC-SOL')[0]);
    await click(textBtn(el, 'Re-check'));
    expect(app.tab()).toBe('check');
    expect(app.checkInput).toBe(POOL);
    expect(app.revealed()).toBe('check-panel');
    fixture.destroy();
  });

  it('an earlier Open is never hidden: on the row and under Missed Opens until opened', async () => {
    const { app, el, fixture } = await setup();
    localStorage.removeItem('lp-close-advisor-seen-opens');
    app.seenOpens.set(new Set());
    app.journal.predictions.set([check('c1', Date.now() - 60_000), { ...check('c2', Date.now() - 120_000), verdict: 'Go', calls: { quick: 'Go', hold: 'Caution' } }]);
    fixture.detectChanges();
    expect(app.feedRows()[0].openP.id).toBe('c2');
    expect(app.missedOpens().length).toBe(1);
    expect(el.textContent).toContain('Missed Opens');
    app.openCheck(app.feedRows()[0].latest);
    expect(app.missedOpens().length).toBe(0);
    fixture.destroy();
  });
});

describe('Positions layout (clicks)', () => {
  const holding = (n: number) => ({
    wallet: { address: 'W' + n, label: 'W' + n, hawkfi: false },
    poolAddress: 'POOL' + n, tokenX: 'T' + n, tokenY: 'SOL', tokenXMint: 'M' + n, tokenYMint: 'So11111111111111111111111111111111111111112',
    binStep: 100, balancesUsd: 100, unclaimedFeesUsd: 1, totalDepositUsd: 100, pnlUsd: 0, pnlPct: 0, feePerTvl24h: 0,
    positions: ['P' + n], positionsOutOfRange: [], pnlReliable: true,
  });
  const assessment = (n: number) => ({ holding: holding(n), risks: [], verdict: 'Hold', reasons: [] });

  beforeEach(() => {
    spyOn(window, 'fetch').and.callFake((async () => new Response('[]', { status: 200 })) as typeof fetch);
    localStorage.removeItem('lp-close-advisor-rail');
    localStorage.removeItem('lp-close-advisor-cards-open');
  });

  async function setup() {
    const fixture = TestBed.createComponent(App);
    const app = fixture.componentInstance as any;
    app.assessments.set([assessment(1), assessment(2)]);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    const byLabel = (l: string) => el.querySelector<HTMLButtonElement>(`button[aria-label="${l}"]`);
    const byText = (t: string) => [...el.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === t);
    const click = async (b: HTMLElement | null | undefined) => {
      b!.click();
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();
    };
    return { fixture, app, el, byLabel, byText, click };
  }

  it('opens a card on click, showing Position, Pool, Signals and Why', async () => {
    const { el, app, click, fixture } = await setup();
    const toggle = el.querySelector<HTMLButtonElement>('article button[aria-expanded]')!;
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    await click(toggle);
    expect(app.expanded().has(app.rowId(app.assessments()[0]))).toBeTrue();
    const headings = [...el.querySelectorAll('article h3')].map((h) => h.textContent?.trim());
    expect(headings).toEqual(jasmine.arrayContaining(['Position', 'Pool', 'Signals', 'Why']));
    fixture.destroy();
  });

  it('folds the Pools column into a rail and back, remembered', async () => {
    const { byLabel, click, app, fixture } = await setup();
    await click(byLabel('Fold the Pools column'));
    expect(app.railFolded()).toBeTrue();
    expect(localStorage.getItem('lp-close-advisor-rail')).toBe('1');
    await click(byLabel('Open the Pools column'));
    expect(app.railFolded()).toBeFalse();
    fixture.destroy();
  });

  it('Expand all / Collapse all opens every card, remembered for new positions', async () => {
    const { byText, click, app, fixture } = await setup();
    await click(byText('Expand all'));
    expect(app.expanded().size).toBe(2);
    expect(localStorage.getItem('lp-close-advisor-cards-open')).toBe('1');
    // A new position opens too.
    app.assessments.set([assessment(1), assessment(2), assessment(3)]);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(app.expanded().size).toBe(3);
    await click(byText('Collapse all'));
    expect(app.expanded().size).toBe(0);
    expect(localStorage.getItem('lp-close-advisor-cards-open')).toBe('0');
    fixture.destroy();
  });
});

describe('Alerts about held positions', () => {
  beforeEach(() => {
    spyOn(window, 'fetch').and.callFake((async () => new Response('[]', { status: 200 })) as typeof fetch);
  });

  const SOL = 'So11111111111111111111111111111111111111112';
  const summary = (address: string) => ({ address, name: 'ABC-SOL', tokenX: 'ABC', tokenY: 'SOL', tokenXMint: 'MINTX', tokenYMint: SOL, binStep: 100 });
  async function setup() {
    const fixture = TestBed.createComponent(App);
    const app = fixture.componentInstance as any;
    const holding = {
      wallet: { address: 'W1', label: 'W1', hawkfi: false }, poolAddress: 'POOLX', tokenX: 'ABC', tokenY: 'SOL', tokenXMint: 'MINTX', tokenYMint: SOL,
      binStep: 100, balancesUsd: 100, unclaimedFeesUsd: 0, totalDepositUsd: 100, pnlUsd: 0, pnlPct: 0, feePerTvl24h: 0, positions: ['P'], positionsOutOfRange: [], pnlReliable: true,
    };
    app.assessments.set([{ holding, risks: [], verdict: 'Hold', reasons: [] }]);
    const run = spyOn(app, 'runCheck').and.returnValue(Promise.resolve({ call: 'Caution', reasons: [] }));
    return { fixture, app, run };
  }
  const alert = (id: number, addresses: { address: string; kind: string }[]) => ({ id, t: Date.now(), text: '🔥 ABC (ABC)', urls: [], addresses: addresses.map((a) => ({ ...a, from: 'test' })) });

  it('an alert about the pool you hold starts no check; it goes on the position card', async () => {
    const { fixture, app, run } = await setup();
    await app.handleTingAlert(alert(7, [{ address: 'POOLX', kind: 'pool' }]));
    expect(run).not.toHaveBeenCalled();
    expect(app.tingResults().get(7).heldSkip).toBeTrue();
    expect(app.alerts().some((x: any) => x.key === app.rowId(app.assessments()[0]))).toBeTrue();
    fixture.destroy();
  });

  it('the first alert about another pool of a token you hold is checked, tagged as such', async () => {
    const { fixture, app, run } = await setup();
    spyOn(app.meteora, 'poolDetail').and.callFake(async (a: string) => (a === 'POOLY' ? { summary: summary('POOLY'), stats: {} } : undefined));
    await app.handleTingAlert(alert(8, [{ address: 'POOLY', kind: 'pool' }, { address: 'MINTX', kind: 'token' }]));
    expect(run).toHaveBeenCalledTimes(1);
    expect((run.calls.mostRecent().args as any[])[1].heldTokenNewPool).toBeTrue();
    expect(app.tingResults().get(8).heldSkip).toBeUndefined();
    fixture.destroy();
  });

  it('a token-only alert whose busiest pool is the one you hold is skipped', async () => {
    const { fixture, app, run } = await setup();
    spyOn(app.meteora, 'poolDetail').and.resolveTo(undefined);
    spyOn(app.meteora, 'poolsForToken').and.resolveTo([{ ...summary('POOLX'), tvl: 1, volume24h: 1 }]);
    await app.handleTingAlert(alert(9, [{ address: 'MINTX', kind: 'token' }]));
    expect(run).not.toHaveBeenCalled();
    expect(app.tingResults().get(9).heldSkip).toBeTrue();
    fixture.destroy();
  });

  it('with the setting off, the pool you hold is checked as before', async () => {
    const { fixture, app, run } = await setup();
    app.settings.thresholds.update((t: any) => ({ ...t, skipHeldAlerts: 0 }));
    spyOn(app.meteora, 'poolDetail').and.callFake(async (a: string) => (a === 'POOLX' ? { summary: summary('POOLX'), stats: {} } : undefined));
    await app.handleTingAlert(alert(10, [{ address: 'POOLX', kind: 'pool' }]));
    expect(run).toHaveBeenCalledTimes(1);
    fixture.destroy();
  });
});
