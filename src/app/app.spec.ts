import { TestBed } from '@angular/core/testing';
import { App } from './app';
import { JournalService } from './journal.service';
import { SNAPSHOT_VERSION } from './check-log';
import { holdingId } from './cards';
import { PositionsRefreshService } from './positions-refresh.service';
import { PositionsStore } from './positions.store';
import { AlertsStore } from './alerts.store';
import { ChecksFeedStore } from './checks-feed.store';
import { CheckActions } from './check-actions.service';
import { PoolCheckService } from './pool-check.service';
import { UiPrefsStore } from './ui-prefs.store';
import { IncomingAlertsService } from './incoming-alerts.service';
import { MeteoraService } from './meteora.service';
import { SettingsService } from './settings.service';

/** The browser storage keys these specs touch, put back as they were after each spec. */
const KEYS = ['lp-close-advisor', 'lp-close-advisor-checks', 'lp-close-advisor-tab', 'lp-close-advisor-rail', 'lp-close-advisor-cards-open', 'lp-close-advisor-seen-opens'];
function keepStorage(): void {
  let saved: (string | null)[] = [];
  beforeEach(() => (saved = KEYS.map((k) => localStorage.getItem(k))));
  afterEach(() => KEYS.forEach((k, i) => (saved[i] === null ? localStorage.removeItem(k) : localStorage.setItem(k, saved[i]!))));
}

describe('App shell', () => {
  keepStorage();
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
    expect(tabs.map((t) => t.textContent?.trim())).toEqual(['Positions', 'Pool check', 'Track record', 'Settings', 'Changes']);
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

/**
 * Smoke spec (docs/srs-component-split.md, WP-0): every top tab rendered with made-up content, checked
 * by landmarks (section labels and headings) and no console errors. Every work package of the split
 * must keep it passing. The journal comes in through faked fetch answers; the positions and the alert
 * are seeded into their stores in `seed` below.
 */
describe('App smoke (every tab with content)', () => {
  keepStorage();
  // Made-up, address-shaped strings (base58 alphabet), never real addresses.
  const POOL = 'FakePoo1111111111111111111111111111111111111';
  const MINT = 'FakeMint111111111111111111111111111111111111';
  const WALLET = 'FakeWa11et11111111111111111111111111111111111';
  const SOL = 'So11111111111111111111111111111111111111112';
  const holding = {
    wallet: { address: WALLET, label: 'Test wallet', hawkfi: false },
    poolAddress: POOL, tokenX: 'FAKE', tokenY: 'SOL', tokenXMint: MINT, tokenYMint: SOL,
    binStep: 100, balancesUsd: 150, unclaimedFeesUsd: 2, totalDepositUsd: 150, pnlUsd: 2, pnlPct: 1.3, feePerTvl24h: 4,
    positions: ['FakePos11111111111111111111111111111111111111'], positionsOutOfRange: [], pnlReliable: true,
  };
  const assessment = { holding, risks: [], verdict: 'Close', reasons: [{ criterion: 'Volume', text: 'Volume faded to a third of the last hour', severity: 'high' }] };
  const call = (c: string) => ({ call: c, reasons: ['Volume steady over the last hour'] });
  // A Pool check as the journal keeps it, with its saved result (check-log.ts), so the log shows it in full.
  const result = { name: 'FAKE-SOL', solUsd: 150, a: { ...assessment, verdict: 'Hold', reasons: [] }, v: call('Go'), calls: { quick: call('Go'), hold: call('Caution') } };
  const check = {
    id: 'smoke-check', kind: 'check', t: Date.now() - 5 * 60_000, key: POOL, pool: POOL, symbol: 'FAKE-SOL', mint: MINT,
    inRange: true, label: 'Likely', handScore: 70, model: 'hand', verdict: 'Go', calls: { quick: 'Go', hold: 'Caution' },
    reasons: ['Volume steady over the last hour'], plan: { depositSol: 1, bins: 60, shape: 'Spot', binStep: 100 },
    snapshot: { v: SNAPSHOT_VERSION, r: result },
  };

  let errors: string[];
  beforeEach(() => {
    errors = [];
    spyOn(console, 'error').and.callFake((...a: unknown[]) => errors.push(a.map(String).join(' ')));
    spyOn(window, 'fetch').and.callFake((async (input: RequestInfo | URL) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.endsWith('/api/journal/predictions')) return new Response(JSON.stringify([check]), { status: 200 });
      if (url.endsWith('/api/journal/model')) return new Response('{}', { status: 200 });
      return new Response('[]', { status: 200 });
    }) as typeof fetch);
    for (const k of ['lp-close-advisor-checks', 'lp-close-advisor-tab', 'lp-close-advisor-rail', 'lp-close-advisor-cards-open']) localStorage.removeItem(k);
  });

  /** The positions and the alert, in their stores. */
  function seed(): void {
    TestBed.inject(PositionsRefreshService).assessments.set([assessment as any]);
    TestBed.inject(AlertsStore).pushAlert(holdingId(holding), Date.now(), 'close', 'Close: FAKE-SOL', 'Volume faded to a third of the last hour.');
  }

  async function setup() {
    const fixture = TestBed.createComponent(App);
    const journal = TestBed.inject(JournalService);
    for (let i = 0; i < 50 && !journal.predictions().length; i++) await new Promise((r) => setTimeout(r, 10));
    seed();
    const el: HTMLElement = fixture.nativeElement;
    const settle = async () => {
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();
    };
    await settle();
    const tab = async (name: string) => {
      [...el.querySelectorAll<HTMLButtonElement>('[role=tab]')].find((t) => t.textContent?.trim() === name)!.click();
      await settle();
    };
    const labelled = (l: string) => el.querySelector(`[aria-label="${l}"]`);
    const headings = () => [...el.querySelectorAll('h2, h3')].filter((h) => !h.closest('[hidden]')).map((h) => h.textContent?.trim() ?? '');
    return { fixture, el, settle, tab, labelled, headings };
  }

  it('Positions: the alert and the position card', async () => {
    const { fixture, el, labelled, headings, settle } = await setup();
    expect(labelled('Sections')).not.toBeNull();
    const alerts = labelled('Alerts')!;
    expect(alerts).not.toBeNull();
    expect(headings().some((h) => h.startsWith('Alerts · 1'))).toBeTrue();
    expect(alerts.textContent).toContain('FAKE-SOL');
    const cards = el.querySelectorAll('app-position-card article');
    expect(cards.length).toBe(1);
    // Open the card: its sections are there.
    el.querySelector<HTMLButtonElement>('button[aria-label="Open FAKE-SOL"]')!.click();
    await settle();
    expect(headings()).toEqual(jasmine.arrayContaining(['Position', 'Pool', 'Signals', 'Why']));
    expect(el.textContent).not.toContain(WALLET);
    expect(errors).toEqual([]);
    fixture.destroy();
  });

  it('Pool check: the form, the check log and the saved result', async () => {
    const { fixture, el, tab, labelled, headings, settle } = await setup();
    await tab('Pool check');
    expect(el.querySelector('#check-input')).not.toBeNull();
    // Open the check from the Pools column: the log opens on it, with its saved result.
    [...el.querySelectorAll<HTMLButtonElement>('button')].find((b) => (b.title ?? '').includes('Click to open this check'))!.click();
    await settle();
    expect(labelled('Check log')).not.toBeNull();
    expect(headings()).toEqual(jasmine.arrayContaining(['Check log · 1', 'FAKE-SOL']));
    expect(el.textContent).toContain('Not live.');
    expect(errors).toEqual([]);
    fixture.destroy();
  });

  it('Track record: the calls, recovery and learning sections', async () => {
    const { fixture, el, tab, headings } = await setup();
    await tab('Track record');
    expect(headings()).toEqual(jasmine.arrayContaining(['How the calls did', 'Recovery outlook on held positions', 'How it learns']));
    expect(el.textContent).toContain('1 predictions journaled');
    expect(errors).toEqual([]);
    fixture.destroy();
  });

  it('Settings: every section', async () => {
    const { fixture, tab, labelled, headings } = await setup();
    await tab('Settings');
    expect(labelled('Appearance')).not.toBeNull();
    expect(labelled('Alert sounds')).not.toBeNull();
    expect(headings()).toEqual(jasmine.arrayContaining(['Appearance', 'Alert sounds', 'Wallets', 'Watched wallets', 'Data keys', 'API usage']));
    expect(errors).toEqual([]);
    fixture.destroy();
  });
});

describe('Pools card actions (clicks)', () => {
  keepStorage();
  const POOL = 'P1111111111111111111111111111111111111111';
  const check = (id: string, t: number) => ({ id, kind: 'check', t, key: POOL, pool: POOL, symbol: 'ABC-SOL', mint: undefined, verdict: 'Caution', calls: { quick: 'Caution', hold: 'Caution' }, plan: { depositSol: 1, bins: 60, shape: 'Spot', binStep: 100 } });

  beforeEach(() => {
    spyOn(window, 'fetch').and.callFake((async () => new Response('[]', { status: 200 })) as typeof fetch);
    localStorage.removeItem('lp-close-advisor-checks');
  });

  async function setup() {
    const fixture = TestBed.createComponent(App);
    const journal = TestBed.inject(JournalService);
    journal.predictions.set([check('c1', Date.now() - 60_000), check('c2', Date.now() - 120_000)] as any);
    const app = { journal, feed: TestBed.inject(ChecksFeedStore), actions: TestBed.inject(CheckActions), ui: TestBed.inject(UiPrefsStore), pc: TestBed.inject(PoolCheckService) };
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
    expect(app.feed.feedRows().length).toBe(1);
    expect(app.feed.feedRows()[0].latest.id).toBe('c1');
    expect(app.feed.feedRows()[0].n).toBe(2);
    // Two checks you ran yourself: one source, counted.
    expect(el.textContent).toContain('↻2');
    fixture.destroy();
  });

  it('click the row: switches to Pool check with that check open in the log', async () => {
    const { el, click, app, fixture } = await setup();
    const row = [...el.querySelectorAll<HTMLButtonElement>('button')].find((b) => (b.title ?? '').includes('Click to open this check'))!;
    await click(row);
    expect(app.ui.tab()).toBe('check');
    expect(app.feed.logOpen().has('c1')).toBeTrue();
    expect(app.actions.revealed()).toBe('log-c1');
    fixture.destroy();
  });

  it('remove (in the opened row): only that check goes, with Undo that brings it back', async () => {
    const { btn, click, el, app, fixture } = await setup();
    await click(btn('Details for ABC-SOL')[0]);
    await click(textBtn(el, 'Remove'));
    expect(app.feed.feedRows().map((r) => r.latest.id)).toEqual(['c2']);
    await click(textBtn(el, 'Undo'));
    expect(app.feed.feedRows()[0].n).toBe(2);
    fixture.destroy();
  });

  it('re-check (in the opened row): your own check, on the Pool check tab, panel brought into view', async () => {
    const { btn, click, el, app, fixture } = await setup();
    await click(btn('Details for ABC-SOL')[0]);
    await click(textBtn(el, 'Re-check'));
    expect(app.ui.tab()).toBe('check');
    expect(app.pc.checkInput).toBe(POOL);
    expect(app.actions.revealed()).toBe('check-panel');
    fixture.destroy();
  });

  it('an earlier Open is never hidden: on the row and under Missed Opens until opened', async () => {
    const { app, el, fixture } = await setup();
    localStorage.removeItem('lp-close-advisor-seen-opens');
    app.feed.seenOpens.set(new Set());
    app.journal.predictions.set([check('c1', Date.now() - 60_000), { ...check('c2', Date.now() - 120_000), verdict: 'Go', calls: { quick: 'Go', hold: 'Caution' } }] as any);
    fixture.detectChanges();
    expect(app.feed.feedRows()[0].openP!.id).toBe('c2');
    expect(app.feed.missedOpens().length).toBe(1);
    expect(el.textContent).toContain('Missed Opens');
    app.actions.openCheck(app.feed.feedRows()[0].latest);
    expect(app.feed.missedOpens().length).toBe(0);
    fixture.destroy();
  });
});

describe('Positions layout (clicks)', () => {
  keepStorage();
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
    const refresh = TestBed.inject(PositionsRefreshService);
    refresh.assessments.set([assessment(1), assessment(2)] as any);
    const app = { assessments: refresh.assessments, expanded: TestBed.inject(PositionsStore).expanded, ui: TestBed.inject(UiPrefsStore) };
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
    expect(app.expanded().has(holdingId(app.assessments()[0].holding))).toBeTrue();
    const headings = [...el.querySelectorAll('article h3')].map((h) => h.textContent?.trim());
    expect(headings).toEqual(jasmine.arrayContaining(['Position', 'Pool', 'Signals', 'Why']));
    fixture.destroy();
  });

  it('folds the Pools column into a rail and back, remembered', async () => {
    const { byLabel, click, app, fixture } = await setup();
    await click(byLabel('Fold the Pools column'));
    expect(app.ui.railFolded()).toBeTrue();
    expect(localStorage.getItem('lp-close-advisor-rail')).toBe('1');
    await click(byLabel('Open the Pools column'));
    expect(app.ui.railFolded()).toBeFalse();
    fixture.destroy();
  });

  it('Expand all / Collapse all opens every card, remembered for new positions', async () => {
    const { byText, click, app, fixture } = await setup();
    await click(byText('Expand all'));
    expect(app.expanded().size).toBe(2);
    expect(localStorage.getItem('lp-close-advisor-cards-open')).toBe('1');
    // A new position opens too.
    app.assessments.set([assessment(1), assessment(2), assessment(3)] as any);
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
  keepStorage();
  beforeEach(() => {
    spyOn(window, 'fetch').and.callFake((async () => new Response('[]', { status: 200 })) as typeof fetch);
  });

  const SOL = 'So11111111111111111111111111111111111111112';
  const summary = (address: string) => ({ address, name: 'ABC-SOL', tokenX: 'ABC', tokenY: 'SOL', tokenXMint: 'MINTX', tokenYMint: SOL, binStep: 100 });
  async function setup() {
    const fixture = TestBed.createComponent(App);
    const incoming = TestBed.inject(IncomingAlertsService);
    const app = {
      refresh: TestBed.inject(PositionsRefreshService),
      pc: TestBed.inject(PoolCheckService),
      meteora: TestBed.inject(MeteoraService),
      settings: TestBed.inject(SettingsService),
      alerts: TestBed.inject(AlertsStore).alerts,
      tingResults: incoming.tingResults,
      handleTingAlert: (al: unknown) => incoming.handleTingAlert(al as never),
    };
    const holding = {
      wallet: { address: 'W1', label: 'W1', hawkfi: false }, poolAddress: 'POOLX', tokenX: 'ABC', tokenY: 'SOL', tokenXMint: 'MINTX', tokenYMint: SOL,
      binStep: 100, balancesUsd: 100, unclaimedFeesUsd: 0, totalDepositUsd: 100, pnlUsd: 0, pnlPct: 0, feePerTvl24h: 0, positions: ['P'], positionsOutOfRange: [], pnlReliable: true,
    };
    app.refresh.assessments.set([{ holding, risks: [], verdict: 'Hold', reasons: [] }] as any);
    const run = spyOn(app.pc, 'runCheck').and.returnValue(Promise.resolve({ call: 'Caution', reasons: [] }) as any);
    return { fixture, app, run };
  }
  const alert = (id: number, addresses: { address: string; kind: string }[]) => ({ id, t: Date.now(), text: '🔥 ABC (ABC)', urls: [], addresses: addresses.map((a) => ({ ...a, from: 'test' })) });

  it('an alert about the pool you hold starts no check; it goes on the position card', async () => {
    const { fixture, app, run } = await setup();
    await app.handleTingAlert(alert(7, [{ address: 'POOLX', kind: 'pool' }]));
    expect(run).not.toHaveBeenCalled();
    expect(app.tingResults().get(7)!.heldSkip).toBeTrue();
    expect(app.alerts().some((x) => x.key === holdingId(app.refresh.assessments()[0].holding))).toBeTrue();
    fixture.destroy();
  });

  it('the first alert about another pool of a token you hold is checked, tagged as such', async () => {
    const { fixture, app, run } = await setup();
    spyOn(app.meteora, 'poolDetail').and.callFake(async (a: string) => (a === 'POOLY' ? { summary: summary('POOLY'), stats: {} } : undefined) as any);
    await app.handleTingAlert(alert(8, [{ address: 'POOLY', kind: 'pool' }, { address: 'MINTX', kind: 'token' }]));
    expect(run).toHaveBeenCalledTimes(1);
    expect((run.calls.mostRecent().args as any[])[1].heldTokenNewPool).toBeTrue();
    expect(app.tingResults().get(8)!.heldSkip).toBeUndefined();
    fixture.destroy();
  });

  it('a token-only alert whose busiest pool is the one you hold is skipped', async () => {
    const { fixture, app, run } = await setup();
    spyOn(app.meteora, 'poolDetail').and.resolveTo(undefined);
    spyOn(app.meteora, 'poolsForToken').and.resolveTo([{ ...summary('POOLX'), tvl: 1, volume24h: 1 }] as any);
    await app.handleTingAlert(alert(9, [{ address: 'MINTX', kind: 'token' }]));
    expect(run).not.toHaveBeenCalled();
    expect(app.tingResults().get(9)!.heldSkip).toBeTrue();
    fixture.destroy();
  });

  it('with the setting off, the pool you hold is checked as before', async () => {
    const { fixture, app, run } = await setup();
    app.settings.thresholds.update((t: any) => ({ ...t, skipHeldAlerts: 0 }));
    spyOn(app.meteora, 'poolDetail').and.callFake(async (a: string) => (a === 'POOLX' ? { summary: summary('POOLX'), stats: {} } : undefined) as any);
    await app.handleTingAlert(alert(10, [{ address: 'POOLX', kind: 'pool' }]));
    expect(run).toHaveBeenCalledTimes(1);
    fixture.destroy();
  });
});
