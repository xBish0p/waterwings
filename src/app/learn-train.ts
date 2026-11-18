/**
 * Every learned model at once, from the journal's predictions and outcomes. Pure and self-contained, so
 * it runs in a background worker (learn.worker.ts): on the page's main thread it froze the app for about
 * 7.5 s on Corey's journal (17 Nov trace: train 4.3 s, beatsHand 1.5 s).
 */
import { Model, Outcome, Prediction, beatsHand, entryExamples, entryExamplesAt, examples, train } from './learn';

/** Outcome horizons, minutes: the recovery outlook (4 h) and the short one (15 min). */
export const LABEL_H = 240;
export const SHORT_H = 15;

export interface TrainedModels {
  model: Model;
  examples: number;
  model15: Model;
  examples15: number;
  entry: Model;
  entryExamples: number;
  entryQuick: Model;
  entryQuickN: number;
  entryQuickBeats: boolean;
  entryHold: Model;
  entryHoldN: number;
  entryHoldBeats: boolean;
  trainedAt: number;
}

export function trainAll(predictions: Prediction[], outcomes: Outcome[], since: number, now: number): TrainedModels {
  const ex = examples(predictions, outcomes, LABEL_H, since);
  const ex15 = examples(predictions, outcomes, SHORT_H, since);
  const exEntry = entryExamples(predictions, outcomes, since);
  const exQuick = entryExamplesAt(predictions, outcomes, 15, since);
  const exHold = entryExamplesAt(predictions, outcomes, 240, since);
  return {
    model: train(ex),
    examples: ex.length,
    model15: train(ex15),
    examples15: ex15.length,
    entry: train(exEntry),
    entryExamples: exEntry.length,
    entryQuick: train(exQuick),
    entryQuickN: exQuick.length,
    entryQuickBeats: beatsHand(exQuick).beats,
    entryHold: train(exHold),
    entryHoldN: exHold.length,
    entryHoldBeats: beatsHand(exHold).beats,
    trainedAt: now,
  };
}
