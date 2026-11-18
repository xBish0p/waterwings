import { trainAll } from './learn-train';

describe('training every model', () => {
  it('returns every model and its example counts, stamped with the time (as the worker sends back)', () => {
    const m = trainAll([], [], 0, 123);
    expect(m.trainedAt).toBe(123);
    expect([m.examples, m.examples15, m.entryExamples, m.entryQuickN, m.entryHoldN]).toEqual([0, 0, 0, 0, 0]);
    expect(m.model).toBeDefined();
    expect(m.entryHold).toBeDefined();
  });
});
