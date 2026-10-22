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
 * Adds an alert to the list (newest first). It merges into an existing row only when that row is
 * for the same position or token, the same kind and source, and its latest alert is at most two
 * minutes older; otherwise it gets a row of its own. Keeps at most 50 rows.
 */
export function addAlert(list: AlertRow[], id: number, key: string, e: AlertEntry): AlertRow[] {
  const prev = list.find((a) => a.key === key && a.latestKind === e.kind && a.source === e.source && e.t - a.t <= ALERT_MERGE_MS);
  const rest = list.filter((a) => a !== prev);
  const earlier = prev ? [{ t: prev.t, kind: prev.latestKind, title: prev.title, body: prev.body, source: prev.source }, ...prev.earlier].slice(0, 20) : [];
  return [{ ...e, id, key, latestKind: e.kind, count: (prev?.count ?? 0) + 1, earlier }, ...rest].slice(0, 50);
}

/** Newest first by each row's latest alert; severity shows in colour, not position. */
export function sortAlerts(list: AlertRow[]): AlertRow[] {
  return [...list].sort((a, b) => b.t - a.t);
}
