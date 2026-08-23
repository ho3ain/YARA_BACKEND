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
  HOUR = 'hour',
  DAY = 'day',
  MONTH = 'month',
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
  cycle_on_days?: number | null;
  cycle_off_days?: number | null;
}

export function validateMedicationSchedule(
  schedule: MedicationScheduleDefinition,
): void {
  const times = schedule.time_of_day ?? [];
  const days = schedule.specific_days ?? [];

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
      if (times.length < 1) {
        throw new BadRequestException(
          'multiple_times_daily requires at least one time',
        );
      }
      return;
    case MedicationPlanType.SPECIFIC_DAYS:
      if (days.length < 1 || times.length < 1) {
        throw new BadRequestException(
          'specific_days requires days and at least one time',
        );
      }
      return;
    case MedicationPlanType.INTERVAL:
      if (
        !schedule.frequency_count ||
        schedule.frequency_count < 1 ||
        !schedule.frequency_unit
      ) {
        throw new BadRequestException(
          'interval requires positive frequency_count and frequency_unit',
        );
      }
      return;
    case MedicationPlanType.CYCLIC:
      if (
        !schedule.cycle_on_days ||
        schedule.cycle_on_days < 1 ||
        !schedule.cycle_off_days ||
        schedule.cycle_off_days < 1 ||
        times.length < 1
      ) {
        throw new BadRequestException(
          'cyclic requires positive on/off days and at least one time',
        );
      }
      return;
    case MedicationPlanType.AS_NEEDED:
      return;
  }
}
