import {
  ProgressDayGroup,
  ProgressEvent,
  ProgressMonthInfo,
} from './progress.types';
import { toLocalDayKey, toLocalMonthKey } from './timezone.util';

/**
 * Day/month bucketing — the single place where "which local day does this
 * event belong to?" is answered, so the dashboard list, the charts and the
 * PDF export can never disagree with each other.
 */

/** Stable order: newest day first, then newest event within the day. */
export function groupEventsByDay(
  events: ProgressEvent[],
  options: { limitPerDay?: number; onlyDaysWithEvents?: boolean } = {},
): ProgressDayGroup[] {
  const buckets = new Map<string, ProgressEvent[]>();
  for (const event of events) {
    const list = buckets.get(event.day_key);
    if (list) list.push(event);
    else buckets.set(event.day_key, [event]);
  }

  const groups: ProgressDayGroup[] = [...buckets.entries()]
    .map(([day_key, list]) => {
      const sorted = [...list].sort((a, b) =>
        a.time < b.time ? 1 : a.time > b.time ? -1 : 0,
      );
      const limit = options.limitPerDay;
      return {
        day_key,
        event_count: sorted.length,
        events:
          typeof limit === 'number' && limit > 0
            ? sorted.slice(0, limit)
            : sorted,
      };
    })
    .sort((a, b) =>
      a.day_key < b.day_key ? 1 : a.day_key > b.day_key ? -1 : 0,
    );

  return groups;
}

/**
 * Day groups for a whole window. `dayKeys` is the authoritative set of days
 * (resolved from the subject's timezone), so grouping never invents a day from
 * a mis-parsed timestamp.
 *
 * `event_count` is the true count for the day while `events` may be clipped by
 * `limitPerDay` — the list card shows "N رویداد" from the count, so a quiet
 * payload cannot lie about a busy day.
 *
 * Empty days are dropped by default (a health list of 30 "nothing recorded"
 * rows is noise); `includeEmptyDays` exists for charts, which need a point for
 * every day of the window to keep the axis honest.
 */
export function groupEventsByDayKeys(
  events: ProgressEvent[],
  dayKeys: string[],
  options: { limitPerDay?: number; includeEmptyDays?: boolean } = {},
): ProgressDayGroup[] {
  const { limitPerDay, includeEmptyDays = false } = options;
  const byDay = new Map<string, ProgressEvent[]>();
  for (const event of events) {
    const list = byDay.get(event.day_key);
    if (list) list.push(event);
    else byDay.set(event.day_key, [event]);
  }

  return [...new Set(dayKeys)]
    .sort()
    .reverse()
    .map((day_key) => {
      const list = (byDay.get(day_key) ?? []).sort((a, b) =>
        a.time < b.time ? 1 : a.time > b.time ? -1 : 0,
      );
      return {
        day_key,
        event_count: list.length,
        events: limitPerDay ? list.slice(0, limitPerDay) : list,
      };
    })
    .filter((group) => includeEmptyDays || group.event_count > 0);
}

/** Count of events per subject-local month, for "which months can I export?". */
export function monthsFromEvents(
  timestamps: Array<Date | string>,
  timezone: string,
): Map<string, number> {
  const months = new Map<string, number>();
  for (const stamp of timestamps) {
    const key = toLocalMonthKey(stamp, timezone);
    months.set(key, (months.get(key) ?? 0) + 1);
  }
  return months;
}

export function toMonthInfos(
  perTab: Array<{ tab: string; timestamps: Array<Date | string> }>,
  timezone: string,
): ProgressMonthInfo[] {
  const merged = new Map<
    string,
    { total: number; by_tab: Record<string, number> }
  >();

  for (const { tab, timestamps } of perTab) {
    const counts = monthsFromEvents(timestamps, timezone);
    for (const [month_key, count] of counts) {
      const entry = merged.get(month_key) ?? { total: 0, by_tab: {} };
      entry.total += count;
      entry.by_tab[tab] = (entry.by_tab[tab] ?? 0) + count;
      merged.set(month_key, entry);
    }
  }

  return [...merged.entries()]
    .map(([month_key, entry]) => ({
      month_key,
      event_count: entry.total,
      by_tab: entry.by_tab,
      has_data: entry.total > 0,
    }))
    .sort((a, b) => (a.month_key < b.month_key ? 1 : -1));
}

/** Re-key a day-grouped structure into a flat map for chart lookups. */
export function dayValueMap(
  events: ProgressEvent[],
  timezone: string,
  valueOf: (event: ProgressEvent) => number | null,
): Map<string, number[]> {
  const map = new Map<string, number[]>();
  for (const event of events) {
    const value = valueOf(event);
    if (value === null || Number.isNaN(value)) continue;
    const key = event.day_key || toLocalDayKey(event.at, timezone);
    const list = map.get(key);
    if (list) list.push(value);
    else map.set(key, [value]);
  }
  return map;
}

/** Average of each day's samples, rounded for display. */
export function averagePerDay(
  events: ProgressEvent[],
  timezone: string,
  valueOf: (event: ProgressEvent) => number | null,
  decimals = 1,
): Map<string, number> {
  const grouped = dayValueMap(events, timezone, valueOf);
  const out = new Map<string, number>();
  for (const [day, values] of grouped) {
    const avg = values.reduce((sum, v) => sum + v, 0) / values.length;
    out.set(day, roundTo(avg, decimals));
  }
  return out;
}

export function roundTo(value: number, decimals = 1): number {
  // Averages over an empty bucket and `Number(null)` from a missing measurement
  // both produce NaN/Infinity, and `JSON.stringify` turns NaN into `null`
  // silently — an app chart then renders a phantom zero. Pin it here instead.
  if (!Number.isFinite(value)) return 0;
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}
