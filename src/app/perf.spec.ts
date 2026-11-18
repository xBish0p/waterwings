import { contextAt, labelOf } from './perf';

describe('freeze recorder', () => {
  it('says what was going on when the page froze', () => {
    const s = { steps: [{ name: 'pools list', start: 100, end: 400 }, { name: 'refresh (async)', start: 0, end: 5000 }, { name: 'old', start: 0, end: 50 }], focusAt: 90, click: { at: 80, label: 'Positions' }, scrollAt: -1e9 };
    expect(contextAt(120, 300, s)).toBe('during pools list, refresh (async) · 30 ms after focus · after click "Positions"');
    expect(contextAt(9000, 9100, { steps: [], focusAt: -1e9, scrollAt: 8800 })).toBe('while scrolling');
    expect(contextAt(9000, 9100, { steps: [], focusAt: -1e9, scrollAt: -1e9 })).toBe('');
  });

  it("labels a control by its aria-label or text, short, and never keeps an address", () => {
    const b = document.createElement('button');
    b.textContent = 'Open 7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU on Meteora please, with a long tail of text';
    expect(labelOf(b)).toBe('Open … on Meteora please, with a long ta');
    b.setAttribute('aria-label', 'Fold the Pools column');
    expect(labelOf(b)).toBe('Fold the Pools column');
    expect(labelOf(null)).toBe('');
  });
});
