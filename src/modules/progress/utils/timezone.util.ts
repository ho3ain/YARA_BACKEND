import { DateTime, IANAZone } from 'luxon';

/**
 * Progress timezone helpers.
 *
 * Single rule: every daily/weekly/monthly bucket is computed in the Health
 * Subject's own IANA timezone, and the UTC window fed to SQL is derived from
 * that local day. Nothing here ever uses the server's local time.
 */

export const DEFAULT_TIMEZONE = 'Asia/Tehran';
const DAY_MS = 24 * 60 * 60 * 1000;

/** Validate + normalize an IANA zone; falls back to the app default. */
export function resolveTimezone(timezone?: string | null): string {
  if (timezone && IANAZone.isValidZone(timezone)) {
    return timezone;
  }
  return DEFAULT_TIMEZONE;
}

/** Convert a UTC instant into the local calendar day (YYYY-MM-DD). */
export function toLocalDayKey(
  instant: Date | string | number,
  timezone: string,
): string {
  const dt = DateTime.fromJSDate(
    instant instanceof Date ? instant : new Date(instant),
    { zone: timezone },
  );
  if (!dt.isValid) {
    throw new TypeError(`Unparseable instant: ${String(instant)}`);
  }
  return dt.toISODate() as string;
}

/** Local time ("HH:mm", 24h) of a UTC instant in the subject timezone. */
export function toLocalTime(instant: Date | string, timezone: string): string {
  return DateTime.fromJSDate(new Date(instant), { zone: timezone }).toFormat(
    'HH:mm',
  );
}

/** Inclusive UTC start of the local day named by `dayKey`. */
export function dayStartUtc(dayKey: string, timezone: string): Date {
  return DateTime.fromISO(dayKey, { zone: timezone })
    .startOf('day')
    .toUTC()
    .toJSDate();
}

/** UTC end of the local day named by `dayKey` (last millisecond of the day). */
export function dayEndUtc(dayKey: string, timezone: string): Date {
  return DateTime.fromISO(dayKey, { zone: timezone })
    .endOf('day')
    .toUTC()
    .toJSDate();
}

/** [from, to] UTC bounds covering local days `fromDayKey`..`toDayKey`. */
export function rangeFromDayKeys(
  fromDayKey: string,
  toDayKey: string,
  timezone: string,
): { from: Date; to: Date } {
  return { from: dayStartUtc(fromDayKey, timezone), to: dayEndUtc(toDayKey, timezone) };
}

/** Today's local day key for the subject (not the server). */
export function todayDayKey(timezone: string): string {
  return DateTime.now().setZone(timezone).toISODate() as string;
}

/** Local day key that starts a window of `days` ending today (inclusive). */
export function dayKeyMinusDays(days: number, timezone: string): string {
  return DateTime.now()
    .setZone(timezone)
    .startOf('day')
    .minus({ days: Math.max(0, days - 1) })
    .toISODate() as string;
}

/** First local day key of the Gregorian month `YYYY-MM` (may be the 1st). */
export function monthDayKeys(
  monthKey: string,
  timezone: string,
): { fromDayKey: string; toDayKey: string } {
  const start = DateTime.fromISO(`${monthKey}-01`, {
    zone: 'utc',
  });
  if (!start.isValid) {
    throw new TypeError(`Invalid month key: ${monthKey}`);
  }
  const toDayKey = start.endOf('month').toISODate() as string;
  return { fromDayKey: start.toISODate() as string, toDayKey };
}

/**
 * Map a UTC timestamp to its Gregorian month key (YYYY-MM) as seen by the
 * subject. Used both for "available months" and for the month export.
 */
export function toLocalMonthKey(
  instant: Date | string,
  timezone: string,
): string {
  return toLocalDayKey(instant, timezone).slice(0, 7);
}

/** Enumerate local day keys inclusive; guards against absurd ranges. */
export function enumerateDayKeys(
  fromDayKey: string,
  toDayKey: string,
  maxDays = 400,
): string[] {
  const from = DateTime.fromISO(fromDayKey, { zone: 'utc' });
  const to = DateTime.fromISO(toDayKey, { zone: 'utc' });
  if (!from.isValid || !to.isValid || to < from) return [];

  const days: string[] = [];
  let cursor = from;
  while (cursor <= to && days.length < maxDays) {
    days.push(cursor.toISODate() as string);
    cursor = cursor.plus({ days: 1 });
  }
  return days;
}

/** Whole-day span of a UTC window, used to size chart buckets. */
export function spanInDays(from: Date, to: Date): number {
  return Math.max(1, Math.round((to.getTime() - from.getTime()) / DAY_MS));
}

/**
 * Whether a local day key falls on that timezone's weekend.
 * Iranian week: Saturday starts the week, Friday is the weekend — but the
 * helper stays generic so non-Iranian timezones are still correct.
 */
export function isLocalWeekend(dayKey: string, timezone: string): boolean {
  const weekday = DateTime.fromISO(dayKey, { zone: timezone }).weekday;
  return weekday === 6 || weekday === 7;
}

/** UTC month key for "the month we are in" in the subject timezone. */
export function currentMonthKey(timezone: string): string {
  return todayDayKey(timezone).slice(0, 7);
}
