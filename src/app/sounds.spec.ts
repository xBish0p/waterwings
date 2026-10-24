import { SOUNDS, soundFor } from './sounds';

describe('alert sounds', () => {
  it('gives each signal its own sound', () => {
    expect(soundFor('close').id).toBe('close');
    expect(soundFor('close', 'sell-off').id).toBe('sell-off');
    expect(soundFor('close-soon', 'sell-off').id).toBe('close-soon');
    expect(soundFor('close-soon').id).toBe('close-soon');
    expect(soundFor('watch').id).toBe('watch');
    expect(soundFor('fading').id).toBe('fading');
    expect(soundFor('returning').id).toBe('opportunity');
    expect(soundFor('returning', 'ting').id).toBe('ting-open');
  });

  it('makes every pattern different (pitches, count or rhythm)', () => {
    const keys = SOUNDS.map((s) => JSON.stringify(s.notes.map((n) => [n.f, n.at, n.dur])));
    expect(new Set(keys).size).toBe(SOUNDS.length);
  });
});
