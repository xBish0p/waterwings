/** Layout of a card's range bar: positions as % of its width, and a label under each mark. */
export interface RangeBar {
  lo: number;
  hi: number;
  price: number;
  /** SL tick, when it fits the scale. */
  sl?: number;
  /** The SL is below the scale: an arrow at the left edge. */
  slOff: boolean;
  /** The SL has its own label under the bar (otherwise it goes on a line of its own). */
  slLabeled: boolean;
  labels: { kind: 'low' | 'high' | 'sl' | 'reenter'; at: number; align: 'left' | 'center' | 'right'; text: string; title: string }[];
}

/** How far below the range bottom (in range widths) the SL can be and still share the scale. */
const SL_ON_SCALE_WIDTHS = 0.5;
/** Labels closer than this (% of the bar) would overlap. */
const MIN_GAP = 22;

const signed = (x: number) => `${x > 0 ? '+' : ''}${Math.round(x)}%`;

/**
 * The bar fits the range and the price. The SL shares the scale only when it's within half a range
 * width under the bottom; further out, it would squeeze the range, so it's drawn as an arrow at the
 * left edge and named on its own line.
 */
/**
 * The range as the card shows it. The bar comes from an on-chain bin read and the "in range" text from
 * Meteora, read at different moments: right at an edge they can disagree by a bin (the bar said "0% to
 * re-enter" under "in range"). When Meteora says every position is in range and the bar is off by no more
 * than one bin, the price is put on that edge so the two agree. Display only.
 */
export function shownRange(rg: { lowPct: number; highPct: number }, binStep: number, allIn: boolean): { lowPct: number; highPct: number } {
  if (!allIn) return rg;
  const bin = binStep / 100;
  if (rg.highPct < 0 && rg.highPct >= -bin) return { ...rg, highPct: 0 };
  if (rg.lowPct > 0 && rg.lowPct <= bin) return { ...rg, lowPct: 0 };
  return rg;
}

/**
 * Where the chain read puts the price against the range: above or below it by more than a bin, else
 * undefined (in range, or within the one bin `shownRange` treats as the edge).
 */
export function chainSide(rg: { lowPct: number; highPct: number } | undefined, binStep: number): 'above' | 'below' | undefined {
  if (!rg) return undefined;
  const bin = binStep / 100;
  return rg.highPct < -bin ? 'above' : rg.lowPct > bin ? 'below' : undefined;
}

/**
 * `held`: what the position holds once the price leaves each side (above: all the Y token, SOL in a
 * TOKEN-SOL pool; below: all the X token). With it the re-enter label says which side and what it holds.
 */
export function rangeBar(rg: { lowPct: number; highPct: number }, slPct?: number, held?: { above: string; below: string }): RangeBar {
  const width = Math.max(rg.highPct - rg.lowPct, 1);
  const slOnScale = slPct !== undefined && slPct >= rg.lowPct - width * SL_ON_SCALE_WIDTHS;
  const min = Math.min(rg.lowPct, slOnScale ? slPct! : rg.lowPct, 0);
  const max = Math.max(rg.highPct, 0);
  const pad = Math.max((max - min) * 0.06, 0.5);
  const at = (x: number) => ((x - min + pad) / (max - min + 2 * pad)) * 100;
  const align = (p: number): 'left' | 'center' | 'right' => (p < 12 ? 'left' : p > 88 ? 'right' : 'center');
  const inRange = rg.lowPct <= 0 && rg.highPct >= 0;
  const labels: RangeBar['labels'] = [];
  if (inRange) {
    labels.push({ kind: 'low', at: at(rg.lowPct), align: align(at(rg.lowPct)), text: signed(rg.lowPct), title: 'To the bottom edge' });
    labels.push({ kind: 'high', at: at(rg.highPct), align: align(at(rg.highPct)), text: signed(rg.highPct), title: 'To the top edge' });
  } else {
    const edge = rg.highPct < 0 ? rg.highPct : rg.lowPct;
    const side = rg.highPct < 0 ? 'above' : 'below';
    const text = held ? `${side} range · all ${held[side]} · ${signed(edge)} to re-enter` : `${signed(edge)} to re-enter`;
    labels.push({ kind: 'reenter', at: at(edge), align: align(at(edge)), text, title: `Price ${side} the range${held ? `: the position is all ${held[side]} until the price comes back` : ''}` });
  }
  let slLabeled = false;
  if (slOnScale) {
    const p = at(slPct!);
    // Its own label only when it won't run into another one (the long re-enter label always would).
    if (inRange && labels.every((l) => Math.abs(l.at - p) >= MIN_GAP)) {
      labels.push({ kind: 'sl', at: p, align: align(p), text: `SL ${signed(slPct!)}`, title: 'Suggested stop-loss' });
      slLabeled = true;
    }
  }
  return { lo: at(rg.lowPct), hi: at(rg.highPct), price: at(0), sl: slOnScale ? at(slPct!) : undefined, slOff: slPct !== undefined && !slOnScale, slLabeled: slPct === undefined || slLabeled, labels };
}
