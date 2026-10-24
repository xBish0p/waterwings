/**
 * The token stats in a Ting alert (parsed by server/ting-parse.mjs) and how they're shown. Log
 * only: nothing here feeds the score, the verdict or the alerts.
 */

/** Ting's own figures for the token when the alert was sent (as shown on GMGN). */
export interface TingFields {
  mcapUsd?: number;
  vol5mUsd?: number;
  /** Fees collected on the token so far, SOL. Low for its age suggests wash trading. */
  feesSol?: number;
  liqUsd?: number;
  launchpad?: string;
  ageMin?: number;
  holders?: number;
  botsPct?: number;
  topPct?: number;
  /** The "👑 1/349" figure, as written (meaning not known). */
  crown?: string;
}

/** Fees for age: fees per hour of age, and its percentile among stored alerts of a similar age. */
export interface TingFee {
  feesPerHour: number;
  bucket: string;
  /** How many stored alerts the percentile is taken over. */
  bucketN: number;
  pctile: number;
  tag?: 'low' | 'high';
}

export interface TingStats {
  fields: TingFields;
  fee?: TingFee;
  /** From an LP Army Degen Call rather than a volume alert. */
  call?: boolean;
}

function ageText(min: number): string {
  if (min < 60) return `${Math.round(min)}m`;
  if (min < 1440) return `${Math.round(min / 60)}h`;
  return `${Math.round(min / 1440)}d`;
}

/** One line for Recent checks and the Pool check: "fees 96 SOL · 55m · bots 61% · top 13%". */
export function tingLine(f: TingFields, solUsd?: number): string {
  const parts: string[] = [];
  if (f.feesSol !== undefined) {
    const pct = solUsd && f.mcapUsd ? ((f.feesSol * solUsd) / f.mcapUsd) * 100 : undefined;
    const ofMcap = pct === undefined ? '' : ` (${pct.toFixed(pct < 1 ? 1 : 0)}% of MC)`;
    parts.push(`fees ${f.feesSol < 10 ? f.feesSol.toFixed(1) : f.feesSol.toFixed(0)} SOL${ofMcap}`);
  }
  if (f.ageMin !== undefined) parts.push(ageText(f.ageMin));
  if (f.botsPct !== undefined) parts.push(`bots ${f.botsPct.toFixed(0)}%`);
  if (f.topPct !== undefined) parts.push(`top ${f.topPct.toFixed(0)}%`);
  return parts.join(' · ');
}

/** The Low / High tag's label, and what it is based on (for a tooltip). */
export function feeTagText(fee: TingFee): { label: string; detail: string } | undefined {
  if (!fee.tag) return undefined;
  return {
    label: fee.tag === 'low' ? 'Low fees for its age' : 'High fees for its age',
    detail: `${fee.feesPerHour.toFixed(1)} SOL of fees per hour of age: ${fee.tag === 'low' ? 'bottom' : 'top'} quarter of ${fee.bucketN} stored Ting alerts aged ${fee.bucket}. Display only; not part of the score.`,
  };
}

/**
 * How a Ting alert is listed: its type icon and the token as "Name (TICKER)". LP Army calls start
 * with a "📣 LP Army Degen Calls" header, so the token comes from the line with the ticker in
 * brackets, not the first line.
 */
export function tingName(text: string): { icon: string; name: string; call: boolean } {
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  const call = /LP Army/i.test(lines[0] ?? '');
  const token = lines.find((l, k) => (!call || k > 0) && /\([^()]+\)\s*$/.test(l)) ?? lines[call ? 1 : 0] ?? '';
  const emoji = /^(\p{Extended_Pictographic}️?)\s*/u.exec(token);
  const name = emoji ? token.slice(emoji[0].length) : token;
  return { icon: call ? '📣' : emoji?.[1] ?? '', name, call };
}

/** Recent checks chips: fees (with its low / high tag), token age, bots and top holders. */
export function tingChips(f: TingFields, fee?: TingFee): { text: string; tone?: 'low' | 'high'; title?: string }[] {
  const out: { text: string; tone?: 'low' | 'high'; title?: string }[] = [];
  if (f.feesSol !== undefined) {
    const tag = fee ? feeTagText(fee) : undefined;
    out.push({ text: `fees ${f.feesSol < 10 ? f.feesSol.toFixed(1) : f.feesSol.toFixed(0)} SOL${fee?.tag ? ` · ${fee.tag}` : ''}`, tone: fee?.tag, title: tag?.detail });
  }
  if (f.ageMin !== undefined) out.push({ text: ageText(f.ageMin), title: 'Token age when the alert came in' });
  if (f.botsPct !== undefined) out.push({ text: `bots ${f.botsPct.toFixed(0)}%` });
  if (f.topPct !== undefined) out.push({ text: `top ${f.topPct.toFixed(0)}%`, title: 'Top holders' });
  return out;
}
