import { BadRequestException } from '@nestjs/common';
import {
  MedicationIntervalUnit,
  MedicationPlanType,
  normalizeMedicationIntervalUnit,
  normalizeMedicationPlanType,
  validateMedicationSchedule,
} from './medication-plan-schedule.contract';

describe('Medication plan schedule contract', () => {
  it.each([
    ['daily', MedicationPlanType.MULTIPLE_TIMES_DAILY],
    ['weekly', MedicationPlanType.SPECIFIC_DAYS],
    ['DEFAULT', MedicationPlanType.AS_NEEDED],
    ['twice_daily', MedicationPlanType.TWICE_DAILY],
  ])('normalizes legacy plan type %s', (input, expected) => {
    expect(normalizeMedicationPlanType(input)).toBe(expected);
  });

  it.each([
    ['HOUR', MedicationIntervalUnit.HOUR],
    ['day', MedicationIntervalUnit.DAY],
    [' month ', MedicationIntervalUnit.MONTH],
  ])('normalizes interval unit %s', (input, expected) => {
    expect(normalizeMedicationIntervalUnit(input)).toBe(expected);
  });

  it('accepts each canonical MVP schedule shape', () => {
    const schedules = [
      { plan_type: MedicationPlanType.ONCE_DAILY, time_of_day: ['08:00'] },
      {
        plan_type: MedicationPlanType.TWICE_DAILY,
        time_of_day: ['08:00', '20:00'],
      },
      { plan_type: MedicationPlanType.AS_NEEDED },
      {
        plan_type: MedicationPlanType.INTERVAL,
        frequency_count: 8,
        frequency_unit: MedicationIntervalUnit.HOUR,
        time_of_day: ['08:00'],
      },
      {
        plan_type: MedicationPlanType.MULTIPLE_TIMES_DAILY,
        time_of_day: ['08:00', '14:00', '20:00'],
      },
      {
        plan_type: MedicationPlanType.SPECIFIC_DAYS,
        specific_days: ['Mon', 'Wed'],
        time_of_day: ['08:00'],
      },
      {
        plan_type: MedicationPlanType.CYCLIC,
        cycle_on_days: 21,
        cycle_off_days: 9,
        time_of_day: ['08:00'],
      },
    ];

    schedules.forEach((schedule) =>
      expect(() => validateMedicationSchedule(schedule)).not.toThrow(),
    );
  });

  it('enforces the strict schedule rules (independent cyclic phases, multi 3-10, interval limits, weekdays 1-7)', () => {
    // No fixed 30-day total: both a 28-day and a 31-day cycle are valid.
    expect(() =>
      validateMedicationSchedule({
        plan_type: MedicationPlanType.CYCLIC,
        cycle_on_days: 21,
        cycle_off_days: 7,
        time_of_day: ['08:00'],
      }),
    ).not.toThrow();
    expect(() =>
      validateMedicationSchedule({
        plan_type: MedicationPlanType.CYCLIC,
        cycle_on_days: 20,
        cycle_off_days: 11,
        time_of_day: ['08:00'],
      }),
    ).not.toThrow();
    expect(() =>
      validateMedicationSchedule({
        plan_type: MedicationPlanType.CYCLIC,
        cycle_on_days: 3651,
        cycle_off_days: 7,
        time_of_day: ['08:00'],
      }),
    ).toThrow(BadRequestException);
    expect(() =>
      validateMedicationSchedule({
        plan_type: MedicationPlanType.MULTIPLE_TIMES_DAILY,
        time_of_day: ['08:00', '09:00'],
      }),
    ).toThrow(BadRequestException);
    const elevenTimes = Array.from(
      { length: 11 },
      (_, i) => `${String(i).padStart(2, '0')}:00`,
    );
    expect(() =>
      validateMedicationSchedule({
        plan_type: MedicationPlanType.MULTIPLE_TIMES_DAILY,
        time_of_day: elevenTimes,
      }),
    ).toThrow(BadRequestException);
    expect(() =>
      validateMedicationSchedule({
        plan_type: MedicationPlanType.INTERVAL,
        frequency_count: 999,
        frequency_unit: MedicationIntervalUnit.HOUR,
      }),
    ).toThrow(BadRequestException);
    expect(() =>
      validateMedicationSchedule({
        plan_type: MedicationPlanType.SPECIFIC_DAYS,
        specific_days: ['bogus'],
        time_of_day: ['08:00'],
      }),
    ).toThrow(BadRequestException);
  });

  it('requires one explicit interval anchor and rejects duplicate times', () => {
    expect(() =>
      validateMedicationSchedule({
        plan_type: MedicationPlanType.INTERVAL,
        frequency_count: 8,
        frequency_unit: MedicationIntervalUnit.HOUR,
      }),
    ).toThrow(/exactly one explicit time_of_day anchor/);
    expect(() =>
      validateMedicationSchedule({
        plan_type: MedicationPlanType.INTERVAL,
        frequency_count: 8,
        frequency_unit: MedicationIntervalUnit.HOUR,
        time_of_day: ['08:00', '20:00'],
      }),
    ).toThrow(BadRequestException);
    expect(() =>
      validateMedicationSchedule({
        plan_type: MedicationPlanType.TWICE_DAILY,
        time_of_day: ['08:00', '08:00:00'],
      }),
    ).toThrow(/duplicate times/);
    expect(() =>
      validateMedicationSchedule({
        plan_type: MedicationPlanType.SPECIFIC_DAYS,
        specific_days: ['1', '3'],
        time_of_day: ['08:00', '20:00'],
      }),
    ).not.toThrow();
  });

  it('rejects incomplete schedules', () => {
    expect(() =>
      validateMedicationSchedule({
        plan_type: MedicationPlanType.TWICE_DAILY,
        time_of_day: ['08:00'],
      }),
    ).toThrow(BadRequestException);
    expect(() =>
      validateMedicationSchedule({
        plan_type: MedicationPlanType.INTERVAL,
      }),
    ).toThrow(BadRequestException);
    expect(() =>
      validateMedicationSchedule({
        plan_type: MedicationPlanType.CYCLIC,
        cycle_on_days: 7,
        cycle_off_days: null,
        time_of_day: ['08:00'],
      }),
    ).toThrow(BadRequestException);
  });
});
