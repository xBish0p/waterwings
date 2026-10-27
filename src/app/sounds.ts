/**
 * Alert sounds: a short note pattern per signal, so each one can be told apart without looking.
 * Played with WebAudio (no audio files). Pure apart from play().
 */
import type { AlertKind } from './monitor';

/** One tone: pitch (Hz), start (s from the first note) and length (s). */
export interface Note {
  f: number;
  at: number;
  dur: number;
}

export interface Sound {
  id: 'close-alarm' | 'close' | 'sell-off' | 'close-soon' | 'watch' | 'fading' | 'opportunity' | 'ting-open';
  label: string;
  /** What it sounds like and when it plays (Settings). */
  sounds: string;
  when: string;
  notes: Note[];
  /** Loudness, 0-1 (default 0.15). */
  gain?: number;
}

/** A siren: high and low tones alternating fast for about 2.5 s. */
const siren = (): Note[] => Array.from({ length: 14 }, (_, k) => ({ f: k % 2 ? 740 : 988, at: k * 0.18, dur: 0.17 }));

const run = (fs: number[], gap: number, dur: number): Note[] => fs.map((f, k) => ({ f, at: k * gap, dur }));

export const SOUNDS: Sound[] = [
  { id: 'close-alarm', label: 'Close alarm', sounds: 'a 2.5 s high-low siren, louder', when: 'A position turns Close (Close alarm on): repeats every 30 s until you acknowledge it, at most 5 times', notes: siren(), gain: 0.35 },
  { id: 'close', label: 'Close', sounds: 'two low beeps', when: 'A position turns Close (full check or live volume with confirmation)', notes: run([330, 330], 0.22, 0.17) },
  { id: 'sell-off', label: 'Sell-off', sounds: 'three quick low beeps', when: 'A watched cluster, sniper group or wallet is selling a token you hold', notes: run([294, 294, 294], 0.13, 0.09) },
  { id: 'close-soon', label: 'Close soon', sounds: 'one long low tone', when: 'Volume leaving with borderline signals, or a group starting to sell', notes: run([392], 0, 0.45) },
  { id: 'watch', label: 'Watch', sounds: 'two falling middle tones', when: "A position's full check turns Watch", notes: run([659, 523], 0.16, 0.14) },
  { id: 'fading', label: 'Fading', sounds: 'one short middle tone', when: 'Live volume drops past your Watch setting', notes: run([587], 0, 0.18) },
  { id: 'opportunity', label: 'Opportunity', sounds: 'two rising tones', when: 'Volume returning on a position you hold', notes: run([523, 784], 0.15, 0.14) },
  { id: 'ting-open', label: 'Ting Open', sounds: 'three rising high tones', when: 'A Ting alert or LP Army call checks out as Open', notes: run([659, 880, 1175], 0.12, 0.12) },
];

/** The sound for an alert: sell-offs and Ting alerts have their own, otherwise by kind. */
export function soundFor(kind: AlertKind, source?: 'sell-off' | 'ting'): Sound {
  const id: Sound['id'] =
    source === 'ting' ? 'ting-open' : source === 'sell-off' && kind === 'close' ? 'sell-off' : kind === 'close' ? 'close' : kind === 'close-soon' ? 'close-soon' : kind === 'returning' ? 'opportunity' : kind === 'watch' ? 'watch' : 'fading';
  return SOUNDS.find((s) => s.id === id)!;
}

/** Plays a sound. Browsers may block audio until the page has been clicked; then nothing plays. */
export function play(sound: Sound): void {
  try {
    const ctx = new AudioContext();
    const t0 = ctx.currentTime + 0.02;
    for (const n of sound.notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = n.f;
      gain.gain.setValueAtTime(0.0001, t0 + n.at);
      gain.gain.exponentialRampToValueAtTime(sound.gain ?? 0.15, t0 + n.at + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.001, t0 + n.at + n.dur);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t0 + n.at);
      osc.stop(t0 + n.at + n.dur + 0.02);
    }
    const end = Math.max(...sound.notes.map((n) => n.at + n.dur)) + 0.2;
    setTimeout(() => ctx.close(), end * 1000);
  } catch {
    // Audio blocked: the notification still shows.
  }
}
