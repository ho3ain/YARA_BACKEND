import { BadRequestException } from '@nestjs/common';
import { DateTime } from 'luxon';

const DATE_ONLY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})(?:T.*)?$/;
const TIME_OF_DAY_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/;

function formatDateOnly(year: number, month: number, day: number): string {
  return [
    String(year).padStart(4, '0'),
    String(month).padStart(2, '0'),
    String(day).padStart(2, '0'),
  ].join('-');
}

function isRealCalendarDate(year: number, month: number, day: number): boolean {
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

/**
 * Extract the calendar day represented by a persisted plan date.
 *
 * Plan start/end values are dates, not instants. They reach this layer in
 * three equivalent shapes:
 *   - a `YYYY-MM-DD` string (the normal TypeORM hydration of a date column);
 *   - a UTC-midnight `Date` created from an ISO date string; or
 *   - a local-midnight `Date` produced by the PostgreSQL driver for a date
 *     column in a raw row.
 *
 * Reading the third shape through `toISOString()` moves it to the previous
 * day in positive-offset process timezones, while reading the second shape
 * through local getters moves it to the previous day in negative-offset
 * zones. The exact-UTC-midnight check distinguishes those two shapes and
 * keeps the intended calendar day in both.
 */
export function planDateOnly(
  value: string | Date | null | undefined,
): string | undefined {
  if (value === null || value === undefined) return undefined;

  if (typeof value === 'string') {
    const match = DATE_ONLY_PATTERN.exec(value.trim());
    if (!match) return undefined;
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    return isRealCalendarDate(year, month, day)
      ? formatDateOnly(year, month, day)
      : undefined;
  }

  if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
    return undefined;
  }

  const isUtcMidnight =
    value.getUTCHours() === 0 &&
    value.getUTCMinutes() === 0 &&
    value.getUTCSeconds() === 0 &&
    value.getUTCMilliseconds() === 0;

  return isUtcMidnight
    ? formatDateOnly(
        value.getUTCFullYear(),
        value.getUTCMonth() + 1,
        value.getUTCDate(),
      )
    : formatDateOnly(
        value.getFullYear(),
        value.getMonth() + 1,
        value.getDate(),
      );
}

function normalizeAnchorTime(value: string | undefined): string {
  if (!value || !TIME_OF_DAY_PATTERN.test(value)) return '00:00:00';
  return value.length === 5 ? `${value}:00` : value;
}

/** Naive local start instant for a date-only plan start. */
export function planStartAt(
  value: string | Date | null | undefined,
  anchorTime?: string,
): string | undefined {
  const date = planDateOnly(value);
  return date ? `${date}T${normalizeAnchorTime(anchorTime)}` : undefined;
}

/** Naive local end instant that includes the whole date-only plan end day. */
export function planEndAt(
  value: string | Date | null | undefined,
): string | undefined {
  const date = planDateOnly(value);
  return date ? `${date}T23:59:59` : undefined;
}

/** Interval plans require a real wall-clock anchor, never a guessed midnight. */
export function intervalPlanStartAt(
  date: string | Date | null | undefined,
  time: string | undefined,
  timezone: string,
  createdAt: Date = new Date(),
): string {
  if (!time || !TIME_OF_DAY_PATTERN.test(time)) {
    throw new BadRequestException(
      'interval requires one valid explicit reminder time',
    );
  }
  let day = planDateOnly(date);
  if (date != null && !day)
    throw new BadRequestException('valid interval anchor date is required');
  if (!day) {
    if (!timezone?.trim())
      throw new BadRequestException('valid patient timezone is required');
    const local = DateTime.fromJSDate(createdAt, { zone: timezone });
    if (!local.isValid)
      throw new BadRequestException('valid patient timezone is required');
    day = local.toISODate() ?? undefined;
  }
  if (!day)
    throw new BadRequestException('valid interval anchor date is required');
  return `${day}T${normalizeAnchorTime(time)}`;
}
