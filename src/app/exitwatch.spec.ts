import { addSample, exitOf, newGroup, walletFlows } from './exitwatch';
import { parseHolders, taggedHolders } from './gmgn';

const S = { wallets: 3, pct: 10 };
const T0 = 1_800_000_000_000;
const min = 60_000;

describe('sell-off watch', () => {
  const group = () => newGroup('cluster', 'M', ['a', 'b', 'c', 'd', 'e', 'f'], [100, 100, 100, 100, 100, 100], T0);

  it('is quiet while balances hold', () => {
    const g = group();
    addSample(g, T0 + min, [100, 100, 100, 100, 100, 100]);
    expect(exitOf(g, T0 + min, S).level).toBe('none');
  });

  it('calls the first sells a Watch', () => {
    const g = group();
    expect(addSample(g, T0 + min, [70, 100, 100, 100, 100, 100])).toEqual([0]);
    const x = exitOf(g, T0 + min, S);
    expect(x.level).toBe('watch');
    expect(x.soldWallets).toBe(1);
    expect(x.text).toContain('Cluster starting to sell: 1 of 6');
  });

  it('calls coordinated selling within 10 minutes a Close', () => {
    const g = group();
    addSample(g, T0 + 2 * min, [100, 100, 100, 100, 100, 100]);
    addSample(g, T0 + 8 * min, [20, 30, 50, 100, 100, 100]);
    const x = exitOf(g, T0 + 8 * min, S);
    expect(x.level).toBe('close');
    expect(x.soldWallets10m).toBe(3);
    expect(x.sold10mPct).toBeCloseTo(33.3, 1);
    expect(x.text).toContain('Cluster selling: 3 of 6 wallets sold 33% of their bag in 10 min');
  });

  it('only counts the last 10 minutes for coordination, and selling that is over is not a warning', () => {
    const g = group();
    addSample(g, T0 + 1 * min, [50, 100, 100, 100, 100, 100]);
    addSample(g, T0 + 30 * min, [50, 100, 100, 100, 100, 100]);
    addSample(g, T0 + 31 * min, [50, 100, 98, 100, 100, 100]);
    const x = exitOf(g, T0 + 31 * min, S);
    expect(x.level).toBe('quiet');
    expect(x.text).toContain('quiet for 30 min');
  });

  it('warns about selling in the last 30 minutes, not before', () => {
    const g = group();
    addSample(g, T0 + 15 * min, [100, 100, 100, 100, 100, 100]);
    addSample(g, T0 + 25 * min, [60, 100, 100, 100, 100, 100]);
    expect(exitOf(g, T0 + 25 * min, S).level).toBe('watch');
  });

  it('calls a group that sold most of its bag and went quiet mostly out, with what it still holds', () => {
    const g = { ...group(), supply: 6000 };
    addSample(g, T0 + 1 * min, [0, 0, 0, 0, 0, 100]);
    // Polled every 45s in the app; quiet samples in between.
    for (let m = 5; m <= 40; m += 5) addSample(g, T0 + m * min, [0, 0, 0, 0, 0, 100]);
    const x = exitOf(g, T0 + 40 * min, S);
    expect(x.level).toBe('out');
    expect(x.remainingPct).toBeCloseTo(100 / 60, 5);
    expect(x.text).toContain('mostly out');
  });

  it('watches the dev wallet: first sell, then selling hard', () => {
    const g = newGroup('dev', 'M', ['d'], [1000], T0);
    addSample(g, T0 + min, [1000]);
    expect(exitOf(g, T0 + min, { ...S, bagPct: 10 }).level).toBe('none');
    addSample(g, T0 + 20 * min, [980]);
    expect(exitOf(g, T0 + 20 * min, { ...S, bagPct: 10 }).level).toBe('watch');
    addSample(g, T0 + 25 * min, [700]);
    const x = exitOf(g, T0 + 25 * min, { ...S, bagPct: 10 });
    expect(x.level).toBe('close');
    expect(x.text).toContain('Dev selling');
    expect(exitOf(newGroup('dev', 'M', [], [], T0), T0, S).level).toBe('out');
  });

  it('counts transfers to other wallets as moved, not sold', () => {
    const g = newGroup('snipers', 'M', ['a', 'b', 'c'], [100, 100, 100], T0);
    addSample(g, T0 + min, [0, 100, 100]);
    g.moved.add(0);
    const x = exitOf(g, T0 + min, S);
    expect(x.level).toBe('watch');
    expect(x.soldWallets).toBe(0);
    expect(x.text).toContain('Snipers: 1 of 3 wallets moved tokens');
  });

  it('notes a group adding', () => {
    const g = group();
    addSample(g, T0 + min, [150, 130, 100, 100, 100, 100]);
    expect(exitOf(g, T0 + min, S).level).toBe('adding');
  });
});

describe('watched wallets', () => {
  const S2 = { wallets: 3, pct: 10, bagPct: 10, supplyPct: 0.5 };
  const watched = () => ({ ...newGroup('watched', 'M', ['a', 'b'], [3_400_000, 0], T0), names: ['nyhrox', 'mm'], supply: 100_000_000 });

  it('names who holds and who is buying', () => {
    const g = watched();
    addSample(g, T0 + 20 * min, [3_400_000, 500_000]);
    const f = walletFlows(g, T0 + 20 * min, S2);
    expect(f[0].text).toBe('nyhrox holding 3.4% · holding');
    expect(f[1].state).toBe('buying');
    expect(exitOf(g, T0 + 20 * min, S2).level).toBe('adding');
  });

  it('alerts on a watched wallet selling a real part of its bag, by name', () => {
    const g = watched();
    addSample(g, T0 + 2 * min, [3_400_000, 0]);
    addSample(g, T0 + 5 * min, [2_200_000, 0]);
    const x = exitOf(g, T0 + 5 * min, S2);
    expect(x.level).toBe('close');
    expect(x.text).toBe('nyhrox selling: sold 35% of their bag (1.2% of supply) in 10 min');
  });

  it('calls a small trim a Watch', () => {
    const g = watched();
    addSample(g, T0 + 5 * min, [3_300_000, 0]);
    expect(exitOf(g, T0 + 5 * min, S2).level).toBe('watch');
  });
});

describe('GMGN tagged holders', () => {
  it('watches KOL and smart-money holders automatically, by name or tag', () => {
    const list = parseHolders({ list: [
      { address: 'w1', tags: ['kol'], twitter_name: 'nyhrox' },
      { address: 'w2', maker_token_tags: ['smart_degen'] },
      { address: 'w3', tags: ['sniper'] },
    ] });
    expect(taggedHolders(list)).toEqual([{ owner: 'w1', name: 'nyhrox' }, { owner: 'w2', name: 'GMGN smart degen' }]);
  });
});
