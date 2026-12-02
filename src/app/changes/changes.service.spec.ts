import { TestBed } from '@angular/core/testing';
import { Change, ChangesService, changeKey, keepCurrent, unreadOf } from './changes.service';
import { UiPrefsStore } from '../ui-prefs.store';

const change = (branch: string, at: number, title = branch): Change => ({ branch, title, summary: 's', outcome: 'o', shots: 0, commits: 1, behind: 0, canMerge: true, stat: '', files: [], at });

describe('changes unread', () => {
  it('a change is unread until its version is seen; a new commit makes it unread again', () => {
    const a = change('review/a', 1), b = change('review/b', 2);
    expect(unreadOf([a, b], new Set([changeKey(a)]))).toEqual([b]);
    expect(unreadOf([{ ...a, at: 5 }], new Set([changeKey(a)])).length).toBe(1);
  });
  it('keeps keys of changes still waiting only', () => {
    expect(keepCurrent(['review/a@1', 'review/gone@3'], [change('review/a', 1)])).toEqual(['review/a@1']);
  });
});

describe('ChangesService', () => {
  const KEYS = ['lp-close-advisor-changes-seen', 'lp-close-advisor-changes-notified', 'lp-close-advisor-tab'];
  let saved: (string | null)[];
  let body: Change[];
  let shown: string[];
  beforeEach(() => {
    saved = KEYS.map((k) => localStorage.getItem(k));
    KEYS.forEach((k) => localStorage.removeItem(k));
    body = [];
    shown = [];
    spyOn(window, 'fetch').and.callFake((async () => new Response(JSON.stringify(body), { status: 200 })) as typeof fetch);
    jasmine.clock().install();
  });
  afterEach(() => {
    TestBed.resetTestingModule();
    jasmine.clock().uninstall();
    KEYS.forEach((k, i) => (saved[i] === null ? localStorage.removeItem(k) : localStorage.setItem(k, saved[i]!)));
  });
  function make(granted: boolean): ChangesService {
    spyOnProperty(Notification, 'permission', 'get').and.returnValue(granted ? 'granted' : 'denied');
    const svc = TestBed.inject(ChangesService);
    spyOn(svc as unknown as { notification: (t: string) => Notification | undefined }, 'notification').and.callFake((t: string) => (shown.push(t), undefined));
    return svc;
  }

  it('new changes are unread and notified once; opening the Changes tab marks them seen', async () => {
    const svc = make(true);
    body = [change('review/a', 1, 'Sidebar filter')];
    await svc.refresh();
    expect(svc.unread().length).toBe(1);
    expect(shown).toEqual(['Change ready: Sidebar filter']);
    await svc.refresh();
    expect(shown.length).toBe(1);
    TestBed.inject(UiPrefsStore).setTab('changes');
    TestBed.tick();
    expect(svc.unread().length).toBe(0);
    expect(JSON.parse(localStorage.getItem('lp-close-advisor-changes-seen')!)).toEqual(['review/a@1']);
    // A new commit on it, with another tab open: unread and notified again.
    body = [change('review/a', 9, 'Sidebar filter')];
    TestBed.inject(UiPrefsStore).setTab('positions');
    await svc.refresh();
    expect(svc.unread().length).toBe(1);
    expect(shown.length).toBe(2);
  });

  it("waits for a branch's note before notifying, and survives a browser that cannot show one", async () => {
    const svc = make(true);
    body = [change('review/x', 1)];
    await svc.refresh();
    expect(shown).toEqual([]);
    expect(svc.unread().length).toBe(1);
    (svc as unknown as { notification: jasmine.Spy }).notification.and.throwError('Illegal constructor');
    body = [change('review/x', 1, 'Noted now')];
    await svc.refresh();
    expect(svc.available()).toBeTrue();
    expect(JSON.parse(localStorage.getItem('lp-close-advisor-changes-notified')!)).toEqual(['review/x@1']);
  });

  it('no notification without permission, and none again after a reload', async () => {
    body = [change('review/a', 1, 'A'), change('review/b', 2, 'B')];
    const svc = make(false);
    await svc.refresh();
    expect(shown).toEqual([]);
    expect(JSON.parse(localStorage.getItem('lp-close-advisor-changes-notified')!).sort()).toEqual(['review/a@1', 'review/b@2']);
  });
});
