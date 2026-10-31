import { BadRequestException } from '@nestjs/common';

export enum MedicationPlanType {
  ONCE_DAILY = 'once_daily',
  TWICE_DAILY = 'twice_daily',
  AS_NEEDED = 'as_needed',
  INTERVAL = 'interval',
  MULTIPLE_TIMES_DAILY = 'multiple_times_daily',
  SPECIFIC_DAYS = 'specific_days',
  CYCLIC = 'cyclic',
}

export enum MedicationIntervalUnit {
  MINUTE = 'minute',
  HOUR = 'hour',
  DAY = 'day',
  MONTH = 'month',
}

/**
 * Canonical schedule safety limits (PART 10 / REM schedule contract).
 * Kept in one place so DTO, plan service and reminder engine agree.
 */
export const MEDICATION_INTERVAL_LIMITS: Record<
  MedicationIntervalUnit,
  { min: number; max: number }
> = {
  [MedicationIntervalUnit.MINUTE]: { min: 30, max: 30 },
  [MedicationIntervalUnit.HOUR]: { min: 1, max: 168 },
  [MedicationIntervalUnit.DAY]: { min: 1, max: 365 },
  [MedicationIntervalUnit.MONTH]: { min: 1, max: 12 },
};

/**
 * Cyclic mode has two independently configured phases. There is deliberately
 * NO fixed cycle length such as 30 days: 21 ON + 7 OFF is a 28-day cycle.
 * Each phase is still bounded to a finite, technically safe range.
 */
export const CYCLIC_PHASE_MAX_DAYS = 3650;

/** MULTIPLE_TIMES_DAILY accepts between 3 and 10 administrations/day. */
export const MULTIPLE_TIMES_DAILY_MIN = 3;
export const MULTIPLE_TIMES_DAILY_MAX = 10;

/** Shared upper bound for modes that accept a variable daily time list. */
export const MAX_TIMES_PER_DAY = MULTIPLE_TIMES_DAILY_MAX;

function canonicalTimeForDuplicateCheck(value: string): string {
  return /^\d{2}:\d{2}$/.test(value) ? `${value}:00` : value;
}

function assertNoDuplicateTimes(times: string[]): void {
  const canonical = times.map(canonicalTimeForDuplicateCheck);
  if (new Set(canonical).size !== canonical.length) {
    throw new BadRequestException(
      'time_of_day must not contain duplicate times',
    );
  }
}

const WEEKDAY_ALIASES: Record<string, number> = {
  mon: 1,
  tue: 2,
  wed: 3,
  thu: 4,
  fri: 5,
  sat: 6,
  sun: 7,
};

/**
 * Normalize weekday values to canonical ISO-8601 numeric strings ('1'..'7',
 * Monday=1 .. Sunday=7). Accepts '1'..'7', 'mon'..'sun' (case-insensitive).
 * Returns null when any value is invalid.
 */
export function normalizeSpecificDays(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length === 0) return null;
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
      const alias = WEEKDAY_ALIASES[v.trim().slice(0, 3).toLowerCase()];
      if (alias !== undefined) {
        out.push(String(alias));
        continue;
      }
    }
    return null;
  }
  // Canonical order, de-duplicated
  return Array.from(new Set(out)).sort((a, b) => Number(a) - Number(b));
}

const legacyPlanTypeMap: Record<string, MedicationPlanType> = {
  daily: MedicationPlanType.MULTIPLE_TIMES_DAILY,
  weekly: MedicationPlanType.SPECIFIC_DAYS,
  default: MedicationPlanType.AS_NEEDED,
};

export function normalizeMedicationPlanType(
  value: unknown,
): MedicationPlanType | null {
  if (typeof value !== 'string') return null;
  const normalized = value.trim().toLowerCase();
  return (
    legacyPlanTypeMap[normalized] ??
    (Object.values(MedicationPlanType).includes(
      normalized as MedicationPlanType,
    )
      ? (normalized as MedicationPlanType)
      : null)
  );
}

export function normalizeMedicationIntervalUnit(
  value: unknown,
): MedicationIntervalUnit | null {
  if (typeof value !== 'string') return null;
  const normalized = value.trim().toLowerCase();
  return Object.values(MedicationIntervalUnit).includes(
    normalized as MedicationIntervalUnit,
  )
    ? (normalized as MedicationIntervalUnit)
    : null;
}

export interface MedicationScheduleDefinition {
  plan_type: MedicationPlanType;
  frequency_count?: number | null;
  frequency_unit?: MedicationIntervalUnit | null;
  specific_days?: string[] | null;
  time_of_day?: string[] | null;
  weekend_days?: string[] | null;
  weekend_time_of_day?: string[] | null;
  cycle_on_days?: number | null;
  cycle_off_days?: number | null;
}

const WEEKEND_SUPPORTED_PLAN_TYPES = new Set<MedicationPlanType>([
  MedicationPlanType.ONCE_DAILY,
  MedicationPlanType.TWICE_DAILY,
  MedicationPlanType.MULTIPLE_TIMES_DAILY,
  MedicationPlanType.SPECIFIC_DAYS,
  MedicationPlanType.CYCLIC,
]);

/**
 * Weekend times are an explicit replacement time list for explicitly
 * configured weekend weekdays. They are intentionally unsupported for
 * INTERVAL (replacing a wall-clock time would break the elapsed/anchored
 * interval) and AS_NEEDED (which has no scheduled occurrences).
 */
export function assertValidWeekendOverride(
  schedule: MedicationScheduleDefinition,
): void {
  const hasDays = !!schedule.weekend_days?.length;
  const hasTimes = !!schedule.weekend_time_of_day?.length;
  if (!hasDays && !hasTimes) return;
  if (hasDays !== hasTimes) {
    throw new BadRequestException(
      'weekend_days and weekend_time_of_day must be provided together',
    );
  }
  if (!WEEKEND_SUPPORTED_PLAN_TYPES.has(schedule.plan_type)) {
    throw new BadRequestException(
      `weekend times are not supported for ${schedule.plan_type} plans`,
    );
  }
  const days = normalizeSpecificDays(schedule.weekend_days);
  if (!days || days.length < 1 || days.length > 7) {
    throw new BadRequestException(
      'weekend_days must contain 1-7 valid ISO weekdays',
    );
  }
  const times = schedule.weekend_time_of_day ?? [];
  if (times.length < 1 || times.length > MAX_TIMES_PER_DAY) {
    throw new BadRequestException(
      `weekend_time_of_day must contain 1-${MAX_TIMES_PER_DAY} times`,
    );
  }
  assertNoDuplicateTimes(times);
  if (schedule.plan_type === MedicationPlanType.SPECIFIC_DAYS) {
    const specific = new Set(
      normalizeSpecificDays(schedule.specific_days) ?? [],
    );
    if (!days.some((day) => specific.has(day))) {
      throw new BadRequestException(
        'weekend_days must overlap specific_days for a specific_days plan',
      );
    }
  }
}

export function validateMedicationSchedule(
  schedule: MedicationScheduleDefinition,
): void {
  const times = schedule.time_of_day ?? [];
  if (schedule.plan_type !== MedicationPlanType.AS_NEEDED) {
    assertNoDuplicateTimes(times);
  }
  assertValidWeekendOverride(schedule);

  switch (schedule.plan_type) {
    case MedicationPlanType.ONCE_DAILY:
      if (times.length !== 1) {
        throw new BadRequestException('once_daily requires exactly one time');
      }
      return;
    case MedicationPlanType.TWICE_DAILY:
      if (times.length !== 2) {
        throw new BadRequestException('twice_daily requires exactly two times');
      }
      return;
    case MedicationPlanType.MULTIPLE_TIMES_DAILY:
      if (
        times.length < MULTIPLE_TIMES_DAILY_MIN ||
        times.length > MULTIPLE_TIMES_DAILY_MAX
      ) {
        throw new BadRequestException(
          `multiple_times_daily requires ${MULTIPLE_TIMES_DAILY_MIN}-${MULTIPLE_TIMES_DAILY_MAX} times`,
        );
      }
      return;
    case MedicationPlanType.SPECIFIC_DAYS: {
      const days = normalizeSpecificDays(schedule.specific_days);
      if (
        !days ||
        days.length < 1 ||
        times.length < 1 ||
        times.length > MAX_TIMES_PER_DAY
      ) {
        throw new BadRequestException(
          `specific_days requires 1-7 valid weekdays and 1-${MAX_TIMES_PER_DAY} times`,
        );
      }
      return;
    }
    case MedicationPlanType.INTERVAL: {
      if (
        !schedule.frequency_count ||
        schedule.frequency_count < 1 ||
        !Number.isInteger(schedule.frequency_count) ||
        !schedule.frequency_unit
      ) {
        throw new BadRequestException(
          'interval requires a positive integer frequency_count and frequency_unit',
        );
      }
      const limits = MEDICATION_INTERVAL_LIMITS[schedule.frequency_unit];
      if (
        schedule.frequency_count < limits.min ||
        schedule.frequency_count > limits.max
      ) {
        throw new BadRequestException(
          `interval_count must be between ${limits.min} and ${limits.max} for unit "${schedule.frequency_unit}"`,
        );
      }
      // The first dose is the recurrence anchor. It must be explicit: the
      // backend must never invent a medication time such as 08:00.
      if (times.length !== 1) {
        throw new BadRequestException(
          'interval requires exactly one explicit time_of_day anchor',
        );
      }
      return;
    }
    case MedicationPlanType.CYCLIC: {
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
        times.length > MAX_TIMES_PER_DAY
      ) {
        throw new BadRequestException(
          `cyclic requires integer cycle_on_days and cycle_off_days between 1 and ${CYCLIC_PHASE_MAX_DAYS}, plus 1-${MAX_TIMES_PER_DAY} times`,
        );
      }
      return;
    }
    case MedicationPlanType.AS_NEEDED:
      // PRN: no scheduled occurrences; nothing else to validate.
      return;
  }
}
