import { TestBed } from '@angular/core/testing';
import { HistoryRow, HistoryStore, historyQuery, maskAddresses, rangeFrom } from './history.store';

const NOW = new Date(2026, 11, 4, 15, 30).getTime();
const check = (id: string, t: number): HistoryRow => ({ type: 'check', id, t, source: 'you', name: 'TOK-SOL', pool: 'PoolX', quick: 'Go', hold: 'Caution', reasons: [], plan: {}, marks: { h4: { netPct: 2 } }, quickMark: '✓', holdMark: '✗' });
const page = (rows: HistoryRow[], more = false, total = rows.length) => ({ rows, more, total, summary: { alerts: 0, checks: rows.length, fromAlerts: 0, quickOpens: 0, quickJudged: 0, quickRight: 0, holdOpens: 0, holdJudged: 0, holdRight: 0, holdMedianOf: 0, priceOnly: 0, position: 0 } });

describe('history query', () => {
  it('today starts at local midnight; ranges in days; all has no start', () => {
    expect(rangeFrom('today', NOW)).toBe(new Date(2026, 11, 4).getTime());
    expect(rangeFrom('3d', NOW)).toBe(NOW - 3 * 86_400_000);
    expect(rangeFrom('all', NOW)).toBe(0);
  });
  it('only set filters go in the query', () => {
    expect(historyQuery({ range: 'all', sources: [], q: ' ' })).toBe('');
    expect(historyQuery({ range: '7d', sources: ['ting', 'you'], call: 'Go', outcome: 'wrong', q: 'tok' }, 'x:1', NOW)).toBe(`from=${NOW - 7 * 86_400_000}&sources=ting%2Cyou&call=Go&outcome=wrong&q=tok&before=x%3A1`);
  });
  it('masks address-length base58 strings only', () => {
    expect(maskAddresses('pool ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijk here, 12 SOL')).toBe('pool •••• here, 12 SOL');
  });
});

describe('HistoryStore', () => {
  let answers: ((v: Response) => void)[];
  let urls: string[];
  beforeEach(() => {
    answers = [];
    urls = [];
    spyOn(window, 'fetch').and.callFake(((url: string) => (urls.push(url), new Promise<Response>((r) => answers.push(r)))) as typeof fetch);
  });
  const reply = (i: number, body: unknown) => answers[i](new Response(JSON.stringify(body), { status: 200 }));
  /** Lets fetch's promise chain (response, then its body) finish. */
  const settle = async () => {
    for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r));
  };

  it('reads afresh each time it is shown; Load more appends the next page after the last id', async () => {
    const s = TestBed.inject(HistoryStore);
    s.show(true);
    expect(urls.length).toBe(1);
    reply(0, page([check('a', 2), check('b', 1)], true, 3));
    await settle();
    expect(s.rows().map((r) => r.id)).toEqual(['a', 'b']);
    const more = s.load(true);
    expect(urls[1]).toContain('before=b');
    // Same range start as the first page, so the pages don't shift.
    expect(new URLSearchParams(urls[1].split('?')[1]).get('from')).toBe(new URLSearchParams(urls[0].split('?')[1]).get('from'));
    reply(1, page([check('c', 0)], false, 3));
    await more;
    expect(s.rows().map((r) => r.id)).toEqual(['a', 'b', 'c']);
    expect(s.more()).toBeFalse();
  });

  it('a slow answer to an older filter never replaces the newer one', async () => {
    const s = TestBed.inject(HistoryStore);
    const first = s.load();
    s.setFilter({ q: 'new' });
    reply(1, page([check('new', 1)]));
    reply(0, page([check('old', 1)]));
    await first;
    await settle();
    expect(s.rows().map((r) => r.id)).toEqual(['new']);
    expect(s.loading()).toBeFalse();
  });
});
