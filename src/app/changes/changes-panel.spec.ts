import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { ChangesPanel, diffLines } from './changes-panel';
import { Change, ChangesService } from './changes.service';

const change = (o: Partial<Change> = {}): Change => ({
  branch: 'review/x',
  title: 'Pool ranking',
  summary: 'Ranks pools by fee yield.',
  tests: { app: 420, server: 30, at: 1 },
  shots: 0,
  commits: 2,
  behind: 0,
  canMerge: true,
  stat: '3 files changed',
  files: ['a.ts'],
  at: 0,
  ...o,
});

function make(list: Change[]) {
  const fake = { list: signal(list), available: signal(true), busy: signal(''), message: signal(undefined), shotUrl: () => '', diff: async () => '', merge: jasmine.createSpy('merge').and.resolveTo(true), discard: jasmine.createSpy('discard').and.resolveTo(true) };
  TestBed.configureTestingModule({ providers: [{ provide: ChangesService, useValue: fake }] });
  const f = TestBed.createComponent(ChangesPanel);
  f.detectChanges();
  return { f, fake, el: f.nativeElement as HTMLElement };
}

describe('changes waiting', () => {
  it('colours a diff by line', () => {
    expect(diffLines('diff --git a b\n@@ -1 +1 @@\n-old\n+new\n same').map((l) => l.tone)).toEqual(['file', 'hunk', 'del', 'add', 'plain']);
  });

  it('lists a change with its title and test result, and merges only after the confirm step', async () => {
    const { f, fake, el } = make([change()]);
    expect(el.textContent).toContain('Pool ranking');
    expect(el.textContent).toContain('tests pass');
    (el.querySelector('button[aria-expanded]') as HTMLButtonElement).click();
    f.detectChanges();
    const merge = [...el.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Merge')!;
    merge.click();
    f.detectChanges();
    expect(fake.merge).not.toHaveBeenCalled();
    expect(el.textContent).toContain('Merge into master on this machine?');
  });

  it("shows the code review's verdict, and 'not reviewed' when there was none", () => {
    const { f, el } = make([change({ review: { verdict: 'pass', acceptance: 'met', acceptanceNote: 'Ranks pools as described.', bugs: [], health: { lintErrors: 0, newWarnings: 1 } } }), change({ branch: 'review/y', title: 'Other' })]);
    expect(el.textContent).toContain('review pass');
    expect(el.textContent).toContain('not reviewed');
    (el.querySelector('button[aria-expanded]') as HTMLButtonElement).click();
    f.detectChanges();
    expect(el.textContent).toContain('Outcome: met · Ranks pools as described.');
    expect(el.textContent).toContain('Bugs: none found');
    expect(el.textContent).toContain('Lint: 0 errors, 1 new warnings');
  });

  it('shows the desired outcome first, and says when no screenshot came with it', () => {
    const { f, el } = make([change({ outcome: 'Pools are ranked by fee yield.' })]);
    expect(el.textContent).toContain('No screenshot attached');
    (el.querySelector('button[aria-expanded]') as HTMLButtonElement).click();
    f.detectChanges();
    expect(el.textContent).toContain('What you should seePools are ranked by fee yield.');
  });

  it("won't offer Merge on a change that clashes with one merged since", () => {
    const { f, el } = make([change({ canMerge: false, behind: 3 })]);
    (el.querySelector('button[aria-expanded]') as HTMLButtonElement).click();
    f.detectChanges();
    const merge = [...el.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Merge') as HTMLButtonElement;
    expect(merge.disabled).toBeTrue();
    expect(el.textContent).toContain('clashes with a change merged since');
  });
});
