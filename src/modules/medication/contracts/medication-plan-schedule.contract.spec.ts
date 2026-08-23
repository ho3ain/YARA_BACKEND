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
        cycle_on_days: 7,
        cycle_off_days: 21,
        time_of_day: ['08:00'],
      },
    ];

    schedules.forEach((schedule) =>
      expect(() => validateMedicationSchedule(schedule)).not.toThrow(),
    );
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
