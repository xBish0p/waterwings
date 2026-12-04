import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { FREED_MB, PerfService, RenderTimer, STEP_MS, TAB_NAMES, freedSince, heapMb, contextAt, labelOf, providePerfRenders, stepsAt } from './perf';

describe('freeze recorder', () => {
  it('says what was going on when the page froze', () => {
    const s = { steps: [{ name: 'pools list', start: 100, end: 400 }, { name: 'refresh (async)', start: 0, end: 5000 }, { name: 'old', start: 0, end: 50 }], focusAt: 90, click: { at: 80, label: 'Positions' }, scrollAt: -1e9 };
    expect(contextAt(120, 300, s)).toBe('during pools list, refresh (async) · 30 ms after focus · after click "Positions"');
    expect(contextAt(9000, 9100, { steps: [], focusAt: -1e9, scrollAt: 8800 })).toBe('while scrolling');
    expect(contextAt(9000, 9100, { steps: [], focusAt: -1e9, scrollAt: -1e9 })).toBe('');
  });

  it('names the steps overlapping a long task once each, or none (an unnamed long task)', () => {
    const steps = [{ name: 'render Positions', start: 100, end: 180 }, { name: 'pools list', start: 120, end: 150 }, { name: 'render Positions', start: 300, end: 340 }];
    expect(stepsAt(110, 400, steps)).toEqual(['render Positions', 'pools list']);
    expect(stepsAt(180, 300, steps)).toEqual([]);
    expect(contextAt(150, 320, { steps, focusAt: -1e9, scrollAt: -1e9 })).toBe('during render Positions');
  });

  it("labels a control by its aria-label or text, short, and never keeps an address", () => {
    const b = document.createElement('button');
    b.textContent = 'Open 7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU on Meteora please, with a long tail of text';
    expect(labelOf(b)).toBe('Open … on Meteora please, with a long ta');
    b.setAttribute('aria-label', 'Fold the Pools column');
    expect(labelOf(b)).toBe('Fold the Pools column');
    expect(labelOf(null)).toBe('');
  });

  it('names every top tab', () => {
    expect(Object.values(TAB_NAMES)).toEqual(['Positions', 'Pool check', 'Track record', 'Settings', 'Changes']);
  });
});

describe('render timer', () => {
  it('reports a render pass of STEP_MS or more, and nothing for a quick one or other actions', () => {
    let clock = 0;
    const slow: [number, number][] = [];
    const r = new RenderTimer(() => clock, (s, e) => slow.push([s, e]));
    expect(r.snapshot()).toBe(r);
    expect(r.run(0, () => ((clock += STEP_MS - 1), 'a'))).toBe('a');
    expect(slow).toEqual([]);
    r.run(0, () => (clock += 40));
    expect(slow).toEqual([[STEP_MS - 1, STEP_MS + 39]]);
    // After-render hooks (action 1) run inside a pass: not timed on their own.
    r.run(1, () => (clock += 100));
    expect(slow.length).toBe(1);
  });

  it('still reports a slow pass that throws', () => {
    let clock = 0;
    const slow: number[] = [];
    const r = new RenderTimer(() => clock, (s, e) => slow.push(e - s));
    expect(() => r.run(0, () => { clock += 30; throw new Error('x'); })).toThrowError('x');
    expect(slow).toEqual([30]);
  });

  @Component({
    selector: 'app-slow-probe',
    template: `@if (on()) { <p>{{ slow() }}</p> }`,
    changeDetection: ChangeDetectionStrategy.OnPush,
  })
  class SlowProbe {
    readonly on = signal(false);
    slow(): string {
      const t = performance.now();
      while (performance.now() - t < STEP_MS + 5) { /* a slow template */ }
      return 'done';
    }
  }

  it('Angular hands its render passes to it: a slow one is logged as "render <tab>"', async () => {
    TestBed.configureTestingModule({ providers: [providePerfRenders()] });
    const perf = TestBed.inject(PerfService);
    perf.renderLabel = () => 'Pool check';
    const fixture = TestBed.createComponent(SlowProbe);
    await fixture.whenStable();
    fixture.componentInstance.on.set(true);
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).toContain('done');
    const rows = (perf as unknown as { rows: { kind: string; what?: string; ms: number }[] }).rows;
    const render = rows.find((r) => r.kind === 'step' && r.what === 'render Pool check');
    expect(render).toBeDefined();
    expect(render!.ms).toBeGreaterThanOrEqual(STEP_MS);
    fixture.destroy();
  });

  it('memory: heap in MB where Chrome offers it, and freed memory noted from 20 MB', () => {
    expect(heapMb({ memory: { usedJSHeapSize: 123_456_789, totalJSHeapSize: 200_000_000 } })).toEqual({ mb: 123.5, totalMb: 200 });
    expect(heapMb({})).toBeUndefined();
    expect(freedSince(undefined, 100)).toBeUndefined();
    expect(freedSince(150, 145)).toBeUndefined();
    expect(freedSince(150, 150 - FREED_MB)).toBe(FREED_MB);
  });

  it("a memory row a minute: the heap, the minute's peak, its biggest drop and when, and each store's size", () => {
    const perf = TestBed.inject(PerfService);
    let n = 3;
    perf.size('predictions', () => n);
    perf.size('broken', () => {
      throw new Error('x');
    });
    // Six readings 10 s apart: up to 330, a 60 MB drop at t=4, then 280.
    [300, 320, 330, 270, 275, 280].forEach((mb, i) => perf.memTick({ mb, totalMb: 400 }, i));
    n = 4;
    [281, 282, 283, 284, 285, 286].forEach((mb, i) => perf.memTick({ mb, totalMb: 400 }, 10 + i));
    const rows = (perf as unknown as { rows: { kind: string; mb?: number; peakMb?: number; freedMb?: number; freedAt?: number; sizes?: Record<string, number> }[] }).rows.filter((r) => r.kind === 'mem');
    expect(rows.map((r) => [r.mb, r.peakMb, r.freedMb, r.freedAt, r.sizes])).toEqual([
      [280, 330, 60, 3, { predictions: 3 }],
      [286, 286, undefined, undefined, { predictions: 4 }],
    ]);
  });
});
