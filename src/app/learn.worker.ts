/// <reference lib="webworker" />
/**
 * Trains every learned model off the page's main thread (learn-train.ts), so the app stays responsive
 * while it runs. Gets { predictions, outcomes, since, now }, answers with the trained models.
 */
import { trainAll } from './learn-train';

addEventListener('message', ({ data }) => {
  try {
    postMessage({ ok: true, models: trainAll(data.predictions, data.outcomes, data.since ?? 0, data.now) });
  } catch (e) {
    postMessage({ ok: false, error: String((e as Error)?.message ?? e) });
  }
});
