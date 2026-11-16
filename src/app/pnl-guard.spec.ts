import { guardPnl } from './pnl-guard';

const read = (pct: number, valueUsd = 37.8, depositUsd = 54) => ({ pct, valueUsd, depositUsd });

describe('PnL spike guard', () => {
  it('holds a jump the value does not back up (rockstar: +27% for one refresh at a withdrawal)', () => {
    const g = guardPnl(read(-0.16), read(27.06), undefined);
    expect(g.use).toBe('prev');
    // The next refresh is back to normal: shown, and the spike never was.
    expect(guardPnl(read(-0.16), read(0.73), g.pending).use).toBe('next');
  });

  it('shows a jump once a second refresh confirms it', () => {
    const g = guardPnl(read(1), read(15), undefined);
    expect(g.use).toBe('prev');
    expect(guardPnl(read(1), read(16), g.pending).use).toBe('next');
  });

  it('lets a real move through at once: the value moved with it', () => {
    expect(guardPnl(read(1, 40), read(15, 45.6), undefined).use).toBe('next');
    expect(guardPnl(read(1), read(6), undefined).use).toBe('next');
    expect(guardPnl(undefined, read(27), undefined).use).toBe('next');
  });

  it('waits a refresh when the deposit total changed and PnL moved with it', () => {
    expect(guardPnl(read(2, 40, 54), read(8, 40, 60), undefined).use).toBe('prev');
    expect(guardPnl(read(2, 40, 54), read(2.5, 46, 60), undefined).use).toBe('next');
  });
});
