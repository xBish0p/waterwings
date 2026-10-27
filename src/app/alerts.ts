import { AlertKind } from './monitor';

/** Repeats of the same alert this close together share one alerts row. */
export const ALERT_MERGE_MS = 2 * 60_000;

/** Where an alert came from, when that says more than its kind. */
export type AlertSource = 'sell-off' | 'ting';

export interface AlertEntry {
  t: number;
  kind: AlertKind;
  title: string;
  body: string;
  source?: AlertSource;
}

/** One row of the alerts box: the newest alert of a burst of repeats, and the earlier ones. */
export interface AlertRow extends AlertEntry {
  id: number;
  /** The position (row id) or token the alert is about. */
  key: string;
  /** The newest alert's own kind (the same as `kind`, since only alerts of one kind merge). */
  latestKind: AlertKind;
  count: number;
  /** Earlier alerts merged into this row, newest first. */
  earlier: AlertEntry[];
}

/**
 * Adds an alert to the list (newest first). It merges into an existing row when that row is for
 * the same position or token and source, and either the same kind at most two minutes older, or a
 * warning escalating within five minutes (the row keeps the highest level). Keeps at most 50 rows.
 */
export function addAlert(list: AlertRow[], id: number, key: string, e: AlertEntry): AlertRow[] {
  // A warning that escalates (Fading → Close soon → Close) within a few minutes is one alert at its
  // highest level, not three rows; a later lower one doesn't downgrade it.
  const escalation = (a: AlertRow) => a.key === key && a.source === e.source && SEVERITY[a.latestKind] > 0 && SEVERITY[e.kind] > 0 && SEVERITY[a.latestKind] !== SEVERITY[e.kind] && e.t - a.t <= ESCALATE_MS;
  const prev = list.find((a) => (a.key === key && a.latestKind === e.kind && a.source === e.source && e.t - a.t <= ALERT_MERGE_MS) || escalation(a));
  const rest = list.filter((a) => a !== prev);
  const earlier = prev ? [{ t: prev.t, kind: prev.latestKind, title: prev.title, body: prev.body, source: prev.source }, ...prev.earlier].slice(0, 20) : [];
  const top = prev && SEVERITY[prev.latestKind] > SEVERITY[e.kind] ? { t: e.t, kind: prev.latestKind, title: prev.title, body: prev.body, source: prev.source } : e;
  return [{ ...top, id, key, latestKind: top.kind, count: (prev?.count ?? 0) + 1, earlier }, ...rest].slice(0, 50);
}

/** Warnings this close together about one position count as one escalating alert. */
export const ESCALATE_MS = 5 * 60_000;
/** Warning levels (0 = not a warning, e.g. volume returning). */
const SEVERITY: Record<AlertKind, number> = { returning: 0, fading: 1, watch: 1, 'close-soon': 2, close: 3 };

/** Newest first by each row's latest alert; severity shows in colour, not position. */
export function sortAlerts(list: AlertRow[]): AlertRow[] {
  return [...list].sort((a, b) => b.t - a.t);
}

/** "(first seen 24.0h ago)" in a reason: dropped where the card already shows the time out of range. */
const FIRST_SEEN = /\s*\(first seen [\d.]+h ago\)/i;

/** A reason without its "(first seen …)" note. */
export function withoutFirstSeen(text: string): string {
  return text.replace(FIRST_SEEN, '');
}

const norm = (s: string) =>
  withoutFirstSeen(s)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}%]+/gu, ' ')
    .trim();

/**
 * Whether a card's latest alert only repeats the reason shown above it: the same text (ignoring
 * case, punctuation and the "first seen" note), or an alert raised from that reason (same tone as
 * the verdict, same opening words). Sell-off and Ting alerts always add something.
 */
export function repeatsReason(al: Pick<AlertRow, 'body' | 'title' | 'source' | 'latestKind'>, reason: string | undefined, verdict: string): boolean {
  if (!reason || al.source) return false;
  const a = norm(al.body || al.title);
  const r = norm(reason);
  if (a === r) return true;
  const sameTone = (al.latestKind === 'close' && verdict === 'Close') || (al.latestKind === 'watch' && verdict === 'Watch');
  const head = (s: string) => s.split(' ').slice(0, 6).join(' ');
  return sameTone && head(a) === head(r);
}
