import { BadRequestException } from '@nestjs/common';
import {
  CYCLIC_TOTAL_DAYS,
  MedicationIntervalUnit,
  MedicationPlanType,
  MULTIPLE_TIMES_DAILY_MAX,
  MULTIPLE_TIMES_DAILY_MIN,
  normalizeSpecificDays,
  validateMedicationSchedule,
} from './medication-plan-schedule.contract';
import type { MedicationScheduleDefinition } from './medication-plan-schedule.contract';
import type {
  ReminderScheduleConfig,
} from '../../reminder-core/contracts/reminder-schedule.contract';
import {
  ReminderIntervalUnit,
  ReminderScheduleType,
  validateReminderSchedule,
} from '../../reminder-core/contracts/reminder-schedule.contract';

const TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/;

/**
 * Canonical time shape for the reminder engine: 'HH:mm:ss' (wall clock in
 * the reminder's timezone). Accepts 'HH:mm' or 'HH:mm:ss'.
 */
export function normalizeTimeOfDay(value: unknown): string {
  if (typeof value !== 'string' || !TIME_PATTERN.test(value)) {
    throw new BadRequestException(
      `invalid time_of_day value (expected HH:mm): ${String(value)}`,
    );
  }
  const [raw, hour, minute, second = '00'] = value.match(TIME_PATTERN) as [
    string,
    string,
    string,
    string?,
  ];
  return `${hour}:${minute}:${second}`;
}

/** Map a medication plan interval unit to the reminder interval unit. */
export function mapIntervalUnit(
  unit: MedicationIntervalUnit | null | undefined,
): ReminderIntervalUnit | undefined {
  if (!unit) return undefined;
  switch (unit) {
    case MedicationIntervalUnit.HOUR:
      return ReminderIntervalUnit.HOUR;
    case MedicationIntervalUnit.DAY:
      return ReminderIntervalUnit.DAY;
    case MedicationIntervalUnit.MONTH:
      return ReminderIntervalUnit.MONTH;
    default:
      return undefined;
  }
}

export interface MedicationReminderScheduleInput
  extends MedicationScheduleDefinition {
  /** ISO date (YYYY-MM-DD) in the patient's local timezone. */
  start_date?: string;
  /** Free-text dose (e.g. "2 قرص"); persisted in reminder metadata. */
  quantity_per_dose?: string | null;
}

/**
 * Single canonical mapping: persisted medication schedule ->
 * ReminderScheduleConfig consumed by ReminderScheduleUtil.
 *
 * The reminder engine stays the ONLY occurrence generator: preview,
 * plan creation and plan editing all flow through this function plus
 * ReminderScheduleUtil.generateOccurrences.
 */
export function buildMedicationReminderSchedule(
  input: MedicationReminderScheduleInput,
): ReminderScheduleConfig {
  const schedule: MedicationScheduleDefinition = {
    plan_type: input.plan_type,
    frequency_count: input.frequency_count ?? null,
    frequency_unit: input.frequency_unit ?? null,
    specific_days: input.specific_days ?? null,
    time_of_day: input.time_of_day ?? null,
    cycle_on_days: input.cycle_on_days ?? null,
    cycle_off_days: input.cycle_off_days ?? null,
  };

  // Backend validation is the source of truth (400 on any malformed input).
  validateMedicationSchedule(schedule);

  // Canonical weekday representation ('1'..'7', Monday=1).
  if (schedule.specific_days) {
    schedule.specific_days = normalizeSpecificDays(
      schedule.specific_days,
    ) as string[];
  }

  const times = (schedule.time_of_day ?? []).map(normalizeTimeOfDay);
  const startDate = input.start_date
    ? input.start_date.slice(0, 10)
    : undefined;

  // Explicit canonical mapping between the two schedule enums (they are
  // intentionally distinct; most values share the same wire format).
  const typeMap: Record<MedicationPlanType, ReminderScheduleType> = {
    [MedicationPlanType.ONCE_DAILY]: ReminderScheduleType.ONCE_DAILY,
    [MedicationPlanType.TWICE_DAILY]: ReminderScheduleType.MULTIPLE_TIMES_DAILY,
    [MedicationPlanType.AS_NEEDED]: ReminderScheduleType.AS_NEEDED,
    [MedicationPlanType.INTERVAL]: ReminderScheduleType.INTERVAL,
    [MedicationPlanType.MULTIPLE_TIMES_DAILY]:
      ReminderScheduleType.MULTIPLE_TIMES_DAILY,
    [MedicationPlanType.SPECIFIC_DAYS]: ReminderScheduleType.SPECIFIC_DAYS,
    [MedicationPlanType.CYCLIC]: ReminderScheduleType.CYCLIC,
  };

  const base: ReminderScheduleConfig = {
    type: typeMap[schedule.plan_type],
  };

  switch (schedule.plan_type) {
    case MedicationPlanType.ONCE_DAILY:
      base.times = times;
      base.start_at = `${startDate}T${times[0]}`;
      break;
    case MedicationPlanType.TWICE_DAILY:
    case MedicationPlanType.MULTIPLE_TIMES_DAILY:
      base.times = times;
      base.start_at = `${startDate}T${times[0]}`;
      break;
    case MedicationPlanType.INTERVAL:
      // The first occurrence is anchored at the start date + the initial
      // time; the interval then repeats in the patient's timezone.
      base.interval_count = schedule.frequency_count ?? undefined;
      base.interval_unit = mapIntervalUnit(schedule.frequency_unit);
      base.start_at = `${startDate}T${times[0] ?? '08:00:00'}`;
      break;
    case MedicationPlanType.SPECIFIC_DAYS:
      base.specific_days = schedule.specific_days ?? undefined;
      base.times = times;
      base.start_at = `${startDate}T00:00:00`;
      break;
    case MedicationPlanType.CYCLIC: {
      const on = schedule.cycle_on_days ?? 0;
      const off = schedule.cycle_off_days ?? 0;
      if (on + off !== CYCLIC_TOTAL_DAYS) {
        throw new BadRequestException(
          `cyclic requires cycle_on_days + cycle_off_days === ${CYCLIC_TOTAL_DAYS}`,
        );
      }
      base.cycle_on_days = on;
      base.cycle_off_days = off;
      base.times = times;
      base.start_at = `${startDate}T00:00:00`;
      break;
    }
    case MedicationPlanType.AS_NEEDED:
      // PRN: no scheduled occurrences; the engine returns [] for this type.
      break;
  }

  // Final defensive check against the reminder-level contract.
  validateReminderSchedule(base);
  return base;
}

/** Strict, shared dose validation: positive numeric lead + unit text. */
export function validateDoseQuantity(value: string | null | undefined): void {
  if (value === null || value === undefined) return; // optional
  const trimmed = String(value).trim();
  if (!trimmed) {
    throw new BadRequestException('dose quantity must not be empty');
  }
  const match = trimmed.match(/^(\d+(?:\.\d+)?)\s*(.*)$/);
  if (!match || !Number.isFinite(Number(match[1])) || Number(match[1]) <= 0) {
    throw new BadRequestException(
      'dose quantity must be a positive number followed by a unit (e.g. "2 قرص")',
    );
  }
  if (match[1].length > 9 || Number(match[1]) > 10000) {
    throw new BadRequestException('dose quantity is unrealistically large');
  }
  if (!match[2].trim()) {
    throw new BadRequestException(
      'dose quantity must include a unit (e.g. "2 قرص", "5 ml")',
    );
  }
}

export const MULTIPLE_TIMES_DAILY_RANGE = {
  min: MULTIPLE_TIMES_DAILY_MIN,
  max: MULTIPLE_TIMES_DAILY_MAX,
};
