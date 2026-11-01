import { BadRequestException } from '@nestjs/common';
import { planDateOnly } from '../utils/planDate.util';

export enum ReminderScheduleType {
  ONCE_DAILY = 'once_daily',
  ONE_TIME = 'once',
  INTERVAL = 'interval',
  SPECIFIC_DAYS = 'specific_days',
  MULTIPLE_TIMES_DAILY = 'multiple_times_daily',
  CYCLIC = 'cyclic',
  AS_NEEDED = 'as_needed',
}

export enum ReminderIntervalUnit {
  MINUTE = 'minute',
  HOUR = 'hour',
  DAY = 'day',
  MONTH = 'month',
}

/**
 * Canonical schedule safety limits. Shared with the medication plan
 * contract (MEDICATION_INTERVAL_LIMITS) so both layers validate identically.
 */
export const REMINDER_INTERVAL_LIMITS: Record<
  ReminderIntervalUnit,
  { min: number; max: number }
> = {
  [ReminderIntervalUnit.MINUTE]: { min: 5, max: 1440 },
  [ReminderIntervalUnit.HOUR]: { min: 1, max: 168 },
  [ReminderIntervalUnit.DAY]: { min: 1, max: 365 },
  [ReminderIntervalUnit.MONTH]: { min: 1, max: 12 },
};

/**
 * Cyclic schedules have independently configured ON/OFF phases and no fixed
 * total length. Each phase is bounded for safety; the cycle length is their
 * sum (for example, 21 + 7 = a 28-day cycle).
 */
export const CYCLIC_PHASE_MAX_DAYS = 3650;

/** MULTIPLE_TIMES_DAILY accepts between 3 and 10 administrations/day. */
export const MULTIPLE_TIMES_DAILY_MIN = 3;
export const MULTIPLE_TIMES_DAILY_MAX = 10;
// Generic daily/specific-day reminders may carry up to 24 measurement times.
// Medication-specific validation and cyclic/weekend limits stay unchanged.
export const GENERIC_SCHEDULE_TIMES_MAX = 24;

const TIME_OF_DAY_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/;

function assertValidUniqueTimes(times: string[]): void {
  const canonical = times.map((value) => {
    if (!TIME_OF_DAY_PATTERN.test(value)) {
      throw new BadRequestException(
        'times must use strict HH:mm or HH:mm:ss format',
      );
    }
    return value.length === 5 ? `${value}:00` : value;
  });
  if (new Set(canonical).size !== canonical.length) {
    throw new BadRequestException('times must not contain duplicate times');
  }
}

/**
 * Normalize weekday values to canonical ISO-8601 numeric strings ('1'..'7',
 * Monday=1 .. Sunday=7). Accepts '1'..'7', 'mon'..'sun' (case-insensitive).
 * Returns null when any value is invalid.
 */
export function normalizeSpecificDays(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length === 0) return null;
  const aliases: Record<string, number> = {
    mon: 1,
    tue: 2,
    wed: 3,
    thu: 4,
    fri: 5,
    sat: 6,
    sun: 7,
  };
  const out: string[] = [];
  for (const v of value) {
    if (typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 7) {
      out.push(String(v));
      continue;
    }
    if (typeof v === 'string') {
      const numeric = Number(v);
      if (Number.isInteger(numeric) && numeric >= 1 && numeric <= 7) {
        out.push(String(numeric));
        continue;
      }
      const alias = aliases[v.trim().slice(0, 3).toLowerCase()];
      if (alias !== undefined) {
        out.push(String(alias));
        continue;
      }
    }
    return null;
  }
  return Array.from(new Set(out)).sort((a, b) => Number(a) - Number(b));
}

export interface ReminderScheduleConfig {
  type: ReminderScheduleType;
  start_at?: string;
  end_at?: string;
  at?: string;
  times?: string[];
  weekend_days?: string[];
  weekend_times?: string[];
  interval_count?: number;
  interval_times?: string[];
  interval_unit?: ReminderIntervalUnit;
  specific_days?: string[];
  cycle_on_days?: number;
  cycle_off_days?: number;
}

const WEEKEND_SUPPORTED_TYPES = new Set<ReminderScheduleType>([
  ReminderScheduleType.ONCE_DAILY,
  ReminderScheduleType.MULTIPLE_TIMES_DAILY,
  ReminderScheduleType.SPECIFIC_DAYS,
  ReminderScheduleType.CYCLIC,
]);

function assertValidWeekendOverride(schedule: ReminderScheduleConfig): void {
  const hasDays = !!schedule.weekend_days?.length;
  const hasTimes = !!schedule.weekend_times?.length;
  if (!hasDays && !hasTimes) return;
  if (hasDays !== hasTimes) {
    throw new BadRequestException(
      'weekend_days and weekend_times must be provided together',
    );
  }
  if (!WEEKEND_SUPPORTED_TYPES.has(schedule.type)) {
    throw new BadRequestException(
      `weekend times are not supported for ${schedule.type} reminders`,
    );
  }
  const days = normalizeSpecificDays(schedule.weekend_days);
  if (!days || days.length < 1 || days.length > 7) {
    throw new BadRequestException(
      'weekend_days must contain 1-7 valid ISO weekdays',
    );
  }
  const times = schedule.weekend_times ?? [];
  if (times.length < 1 || times.length > MULTIPLE_TIMES_DAILY_MAX) {
    throw new BadRequestException(
      `weekend_times must contain 1-${MULTIPLE_TIMES_DAILY_MAX} times`,
    );
  }
  assertValidUniqueTimes(times);
  if (schedule.type === ReminderScheduleType.SPECIFIC_DAYS) {
    const specific = new Set(
      normalizeSpecificDays(schedule.specific_days) ?? [],
    );
    if (!days.some((day) => specific.has(day))) {
      throw new BadRequestException(
        'weekend_days must overlap specific_days for a specific_days reminder',
      );
    }
  }
}

export function normalizeReminderSchedule(
  input: Record<string, unknown>,
  now = new Date(),
): ReminderScheduleConfig {
  const rawType =
    typeof input.type === 'string' ? input.type.trim().toLowerCase() : '';
  const hour =
    typeof input.hour === 'string' || typeof input.hour === 'number'
      ? input.hour
      : undefined;
  const minute =
    typeof input.minute === 'string' || typeof input.minute === 'number'
      ? input.minute
      : 0;
  const legacyDailyTime =
    hour !== undefined
      ? `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00`
      : undefined;
  const legacyTime =
    typeof input.time === 'string' ? input.time : legacyDailyTime;
  const rawTimes = Array.isArray(input.times)
    ? input.times.filter((value): value is string => typeof value === 'string')
    : legacyTime
      ? [legacyTime]
      : [];
  if (
    input.interval_times !== undefined &&
    (!Array.isArray(input.interval_times) ||
      input.interval_times.some((value) => typeof value !== 'string'))
  ) {
    throw new BadRequestException(
      'interval_times must be an array of time strings',
    );
  }
  const rawWeekendTimesSource = Array.isArray(input.weekend_times)
    ? input.weekend_times
    : Array.isArray(input.weekend_time_of_day)
      ? input.weekend_time_of_day
      : [];
  const rawWeekendTimes = rawWeekendTimesSource.filter(
    (value): value is string => typeof value === 'string',
  );

  let type: ReminderScheduleType | null = null;
  if (rawType === 'daily' || rawType === 'once_daily') {
    type =
      rawTimes.length > 1
        ? ReminderScheduleType.MULTIPLE_TIMES_DAILY
        : ReminderScheduleType.ONCE_DAILY;
  } else if (
    rawType === 'weekly' ||
    rawType === 'specific_days' ||
    rawType === 'specific_weekdays'
  ) {
    type = ReminderScheduleType.SPECIFIC_DAYS;
  } else if (
    rawType === 'multiple_times_daily' ||
    rawType === 'distributed_daily'
  ) {
    type = ReminderScheduleType.MULTIPLE_TIMES_DAILY;
  } else if (rawType === 'cyclic' || rawType === 'cycle') {
    type = ReminderScheduleType.CYCLIC;
  } else if (rawType === 'as_needed') {
    type = ReminderScheduleType.AS_NEEDED;
  } else if (rawType === 'once') {
    type = ReminderScheduleType.ONE_TIME;
  } else if (rawType === 'interval' || rawType === 'every_x_days') {
    type = ReminderScheduleType.INTERVAL;
  }
  if (!type)
    throw new BadRequestException('Unsupported reminder schedule type');

  let intervalCount = Number(input.interval_count ?? 0);
  let intervalUnit =
    typeof input.interval_unit === 'string'
      ? input.interval_unit.toLowerCase()
      : '';
  if (type === ReminderScheduleType.INTERVAL && input.minutes !== undefined) {
    intervalCount = Number(input.minutes);
    intervalUnit = ReminderIntervalUnit.MINUTE;
  } else if (
    type === ReminderScheduleType.INTERVAL &&
    (input.interval_days !== undefined || input.every_x_days !== undefined)
  ) {
    intervalCount = Number(input.interval_days ?? input.every_x_days);
    intervalUnit = ReminderIntervalUnit.DAY;
  }

  // Date-only aliases are part of several legacy/domain payloads. They
  // must never be silently discarded: a reminder explicitly registered
  // from a calendar day starts on that local day, not at creation time on
  // an earlier day. An explicit canonical start_at/end_at still wins.
  const startDate =
    input.start_date === undefined || input.start_date === null
      ? undefined
      : planDateOnly(input.start_date as string | Date);
  if (
    input.start_date !== undefined &&
    input.start_date !== null &&
    !startDate
  ) {
    throw new BadRequestException('start_date must use YYYY-MM-DD format');
  }
  const endDate =
    input.end_date === undefined || input.end_date === null
      ? undefined
      : planDateOnly(input.end_date as string | Date);
  if (input.end_date !== undefined && input.end_date !== null && !endDate) {
    throw new BadRequestException('end_date must use YYYY-MM-DD format');
  }
  if (startDate && endDate && endDate < startDate) {
    throw new BadRequestException('end_date must not be before start_date');
  }

  const schedule: ReminderScheduleConfig = {
    type,
    start_at:
      typeof input.start_at === 'string'
        ? input.start_at
        : startDate
          ? `${startDate}T00:00:00`
          : now.toISOString(),
    end_at:
      typeof input.end_at === 'string'
        ? input.end_at
        : endDate
          ? `${endDate}T23:59:59`
          : undefined,
    at:
      typeof input.at === 'string'
        ? input.at
        : type === ReminderScheduleType.ONE_TIME
          ? now.toISOString()
          : undefined,
    times: rawTimes,
    weekend_days:
      normalizeSpecificDays(
        Array.isArray(input.weekend_days) ? input.weekend_days : undefined,
      ) ?? undefined,
    weekend_times: rawWeekendTimes.length ? rawWeekendTimes : undefined,
    interval_count: intervalCount || undefined,
    interval_times: Array.isArray(input.interval_times)
      ? input.interval_times.filter(
          (value): value is string => typeof value === 'string',
        )
      : undefined,
    interval_unit: Object.values(ReminderIntervalUnit).includes(
      intervalUnit as ReminderIntervalUnit,
    )
      ? (intervalUnit as ReminderIntervalUnit)
      : undefined,
    specific_days:
      normalizeSpecificDays(
        Array.isArray(input.specific_days)
          ? input.specific_days
          : Array.isArray(input.week_days)
            ? input.week_days
            : undefined,
      ) ?? undefined,
    cycle_on_days:
      Number(input.cycle_on_days ?? input.on_days ?? 0) || undefined,
    cycle_off_days:
      Number(input.cycle_off_days ?? input.off_days ?? 0) || undefined,
  };

  // Reject an explicitly supplied weekend override on a type that cannot
  // honour it instead of silently dropping it during cleanup below.
  assertValidWeekendOverride(schedule);

  // A normalized schedule carries only the fields its selected type uses.
  // This prevents stale values from a prior mode (or an over-broad client
  // payload) from being persisted in schedule_config.
  if (type !== ReminderScheduleType.INTERVAL) {
    schedule.interval_count = undefined;
    schedule.interval_unit = undefined;
    schedule.interval_times = undefined;
  }
  if (type !== ReminderScheduleType.SPECIFIC_DAYS) {
    schedule.specific_days = undefined;
  }
  if (type !== ReminderScheduleType.CYCLIC) {
    schedule.cycle_on_days = undefined;
    schedule.cycle_off_days = undefined;
  }
  if (
    type !== ReminderScheduleType.ONCE_DAILY &&
    type !== ReminderScheduleType.MULTIPLE_TIMES_DAILY &&
    type !== ReminderScheduleType.SPECIFIC_DAYS &&
    type !== ReminderScheduleType.CYCLIC
  ) {
    schedule.times = [];
  }
  if (type !== ReminderScheduleType.ONE_TIME) {
    schedule.at = undefined;
  }

  validateReminderSchedule(schedule);
  return schedule;
}

export function validateReminderSchedule(
  schedule: ReminderScheduleConfig,
): void {
  assertValidWeekendOverride(schedule);
  const times = schedule.times ?? [];
  switch (schedule.type) {
    case ReminderScheduleType.ONCE_DAILY:
      if (times.length !== 1) {
        throw new BadRequestException('once_daily requires exactly one time');
      }
      assertValidUniqueTimes(times);
      return;
    case ReminderScheduleType.MULTIPLE_TIMES_DAILY: {
      // Engine level: any 1-24 times (the wizard's stricter 3-10 rule for
      // the MULTIPLE option is enforced by the medication plan contract;
      // TWICE_DAILY plans legitimately map here with exactly 2 times).
      if (times.length < 1 || times.length > GENERIC_SCHEDULE_TIMES_MAX) {
        throw new BadRequestException(
          `multiple_times_daily requires 1-${GENERIC_SCHEDULE_TIMES_MAX} times`,
        );
      }
      assertValidUniqueTimes(times);
      return;
    }
    case ReminderScheduleType.SPECIFIC_DAYS: {
      const days = normalizeSpecificDays(schedule.specific_days);
      if (
        !days ||
        days.length < 1 ||
        times.length < 1 ||
        times.length > GENERIC_SCHEDULE_TIMES_MAX
      ) {
        throw new BadRequestException(
          `specific_days requires 1-7 valid weekdays and 1-${GENERIC_SCHEDULE_TIMES_MAX} times`,
        );
      }
      assertValidUniqueTimes(times);
      return;
    }
    case ReminderScheduleType.INTERVAL: {
      if (
        !schedule.interval_count ||
        schedule.interval_count < 1 ||
        !Number.isInteger(schedule.interval_count) ||
        !schedule.interval_unit
      ) {
        throw new BadRequestException(
          'interval requires a positive integer interval_count and interval_unit',
        );
      }
      if (schedule.interval_times !== undefined) {
        if (
          schedule.interval_unit !== ReminderIntervalUnit.DAY ||
          schedule.interval_times.length < 1 ||
          schedule.interval_times.length > GENERIC_SCHEDULE_TIMES_MAX
        ) {
          throw new BadRequestException(
            'interval_times requires 1-24 times and a day interval',
          );
        }
        assertValidUniqueTimes(schedule.interval_times);
      }
      const limits = REMINDER_INTERVAL_LIMITS[schedule.interval_unit];
      if (
        schedule.interval_count < limits.min ||
        schedule.interval_count > limits.max
      ) {
        throw new BadRequestException(
          `interval_count must be between ${limits.min} and ${limits.max} for unit "${schedule.interval_unit}"`,
        );
      }
      return;
    }
    case ReminderScheduleType.CYCLIC: {
      const on = schedule.cycle_on_days;
      const off = schedule.cycle_off_days;
      if (
        typeof on !== 'number' ||
        typeof off !== 'number' ||
        !Number.isInteger(on) ||
        !Number.isInteger(off) ||
        on < 1 ||
        off < 1 ||
        on > CYCLIC_PHASE_MAX_DAYS ||
        off > CYCLIC_PHASE_MAX_DAYS ||
        times.length < 1 ||
        times.length > MULTIPLE_TIMES_DAILY_MAX
      ) {
        throw new BadRequestException(
          `cyclic requires integer cycle_on_days and cycle_off_days between 1 and ${CYCLIC_PHASE_MAX_DAYS}, plus 1-${MULTIPLE_TIMES_DAILY_MAX} times`,
        );
      }
      assertValidUniqueTimes(times);
      return;
    }
    case ReminderScheduleType.ONE_TIME:
      if (!schedule.at) throw new BadRequestException('once requires at');
      return;
    case ReminderScheduleType.AS_NEEDED:
      // PRN: never generates scheduled occurrences; nothing else to validate.
      return;
  }
}
