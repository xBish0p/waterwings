import { PeakTp } from './sided';
import { RerangeCall, RerangeResult } from './rerange';
import { ShapeAdvice, ShapeName, ShapeResult } from './shapes';

/** A held position's TP, value, shape, SL and range figures (worked out after each refresh). */
export interface TpRow {
  tp?: PeakTp;
  /** The position's value in SOL at the pool's price, from its on-chain bins, and when it was read. */
  valueSol?: number;
  valueAt?: number;
  /** The positions that value covers (positionSet). */
  valueFor?: string;
  /** The pool's active bin at that read, to tell a real drop from a read in the middle of a re-range. */
  activeId?: number;
  note?: string;
  solUsd: number;
  /** Detected shape from the on-chain shares, e.g. "Curve-like (…), 62% SOL / 38% token, 69 bins". */
  shape?: string;
  /** Why the shape couldn't be read, when it was assumed Spot. */
  assumedSpot?: string;
  /** Modelled as HawkFi re-centring on the price. */
  follows?: boolean;
  /** Suggested SL under the range bottom: price move from now, the position's value change there (before fees), MC. */
  sl?: { pricePct: number; positionPct: number; mcap?: number; basis: string; rule: 'buffer' | 'noise'; bufferPct: number; noisePct: number; winBackH?: number; tooVolatile: boolean };
  shapeReport?: ShapeReport;
  /** The position's range edges as % from today's price (negative = below). */
  range?: { lowPct: number; highPct: number };
  /** Fully out of range: staying vs moving next to the price (rerange.ts), with the call per horizon. */
  rerange?: { res: RerangeResult; calls: { horizonMin: number; call: RerangeCall }[]; pacePct?: number };  /** When these figures were worked out; `stale` when the latest refresh failed and they're older. */
  at?: number;
  stale?: boolean;
}

/** A position's (or planned position's) shape now, the four shapes compared, and the advice. */
export interface ShapeReport {
  current?: ShapeName;
  matchPct?: number;
  results: ShapeResult[];
  advice: ShapeAdvice;
  follows?: boolean;
}

