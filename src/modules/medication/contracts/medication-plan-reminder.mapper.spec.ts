import { BadRequestException } from '@nestjs/common';
import { ReminderScheduleUtil } from '../../reminder-core/utils/reminderSchedule.util';
import {
  buildMedicationReminderSchedule,
  normalizeTimeOfDay,
  validateDoseQuantity,
} from '../contracts/medication-plan-reminder.mapper';
import {
  MedicationIntervalUnit,
  MedicationPlanType,
} from '../contracts/medication-plan-schedule.contract';

describe('medication plan -> reminder schedule mapper', () => {
  it('maps ONCE_DAILY with start date + first time anchor', () => {
    const cfg = buildMedicationReminderSchedule({
      plan_type: MedicationPlanType.ONCE_DAILY,
      time_of_day: ['08:30'],
      start_date: '2026-09-01',
    });
    expect(cfg.type).toBe('once_daily');
    expect(cfg.times).toEqual(['08:30:00']);
    expect(cfg.start_at).toBe('2026-09-01T08:30:00');
  });

  it('maps TWICE_DAILY to multiple_times_daily (2 times)', () => {
    const cfg = buildMedicationReminderSchedule({
      plan_type: MedicationPlanType.TWICE_DAILY,
      time_of_day: ['09:00', '21:00'],
      start_date: '2026-09-01',
    });
    expect(cfg.type).toBe('multiple_times_daily');
    expect(cfg.times).toEqual(['09:00:00', '21:00:00']);
    expect(cfg.start_at).toBe('2026-09-01T09:00:00');
  });

  it('maps INTERVAL (unit + value + initial time anchor)', () => {
    const cfg = buildMedicationReminderSchedule({
      plan_type: MedicationPlanType.INTERVAL,
      frequency_count: 8,
      frequency_unit: MedicationIntervalUnit.HOUR,
      time_of_day: ['08:00'],
      start_date: '2026-09-01',
    });
    expect(cfg.type).toBe('interval');
    expect(cfg.interval_count).toBe(8);
    expect(cfg.interval_unit).toBe('hour');
    expect(cfg.start_at).toBe('2026-09-01T08:00:00');
  });

  it('maps and generates a real 30-minute schedule in the patient timezone', () => {
    const cfg = buildMedicationReminderSchedule({
      plan_type: MedicationPlanType.INTERVAL,
      frequency_count: 30,
      frequency_unit: MedicationIntervalUnit.MINUTE,
      time_of_day: ['08:00'],
      start_date: '2026-09-01',
    });
    expect(cfg.interval_unit).toBe('minute');
    expect(
      ReminderScheduleUtil.generateOccurrences(
        cfg,
        'Asia/Tehran',
        new Date('2026-09-01T04:30:00Z'),
        new Date('2026-09-01T05:30:00Z'),
      ).map((d) => d.toISOString()),
    ).toEqual([
      '2026-09-01T04:30:00.000Z',
      '2026-09-01T05:00:00.000Z',
      '2026-09-01T05:30:00.000Z',
    ]);
    expect(() =>
      buildMedicationReminderSchedule({
        plan_type: MedicationPlanType.INTERVAL,
        frequency_count: 15,
        frequency_unit: MedicationIntervalUnit.MINUTE,
        time_of_day: ['08:00'],
        start_date: '2026-09-01',
      }),
    ).toThrow();
  });

  it('maps SPECIFIC_DAYS to canonical ISO weekdays', () => {
    const cfg = buildMedicationReminderSchedule({
      plan_type: MedicationPlanType.SPECIFIC_DAYS,
      specific_days: ['FRI', 'mon', '3'],
      time_of_day: ['09:15'],
      start_date: '2026-09-01',
    });
    expect(cfg.type).toBe('specific_days');
    expect(cfg.specific_days).toEqual(['1', '3', '5']);
    expect(cfg.times).toEqual(['09:15:00']);
  });

  it('maps CYCLIC 20/10', () => {
    const cfg = buildMedicationReminderSchedule({
      plan_type: MedicationPlanType.CYCLIC,
      cycle_on_days: 20,
      cycle_off_days: 10,
      time_of_day: ['09:00'],
      start_date: '2026-09-01',
    });
    expect(cfg.type).toBe('cyclic');
    expect(cfg.cycle_on_days).toBe(20);
    expect(cfg.cycle_off_days).toBe(10);
  });

  it('maps CYCLIC 21/7 without forcing a 30-day total', () => {
    const cfg = buildMedicationReminderSchedule({
      plan_type: MedicationPlanType.CYCLIC,
      cycle_on_days: 21,
      cycle_off_days: 7,
      time_of_day: ['09:00'],
      start_date: '2026-09-01',
    });
    expect(cfg.cycle_on_days).toBe(21);
    expect(cfg.cycle_off_days).toBe(7);
  });

  it('maps an inclusive end_date to the end of that local day', () => {
    const cfg = buildMedicationReminderSchedule({
      plan_type: MedicationPlanType.ONCE_DAILY,
      time_of_day: ['08:30'],
      start_date: '2026-09-01',
      end_date: '2026-09-03',
    });
    expect(cfg.end_at).toBe('2026-09-03T23:59:59');
    expect(() =>
      buildMedicationReminderSchedule({
        plan_type: MedicationPlanType.ONCE_DAILY,
        time_of_day: ['08:30'],
        start_date: '2026-09-04',
        end_date: '2026-09-03',
      }),
    ).toThrow(/end_date must not be before start_date/);
  });

  it('never invents an interval anchor or a scheduled start date', () => {
    expect(() =>
      buildMedicationReminderSchedule({
        plan_type: MedicationPlanType.INTERVAL,
        frequency_count: 8,
        frequency_unit: MedicationIntervalUnit.HOUR,
        start_date: '2026-09-01',
      }),
    ).toThrow(/exactly one explicit time_of_day anchor/);
    expect(() =>
      buildMedicationReminderSchedule({
        plan_type: MedicationPlanType.ONCE_DAILY,
        time_of_day: ['09:00'],
      }),
    ).toThrow(/start_date is required/);
  });

  it('maps AS_NEEDED without any schedule fields', () => {
    const cfg = buildMedicationReminderSchedule({
      plan_type: MedicationPlanType.AS_NEEDED,
    });
    expect(cfg.type).toBe('as_needed');
    expect(cfg.times).toBeUndefined();
    expect(cfg.start_at).toBeUndefined();
  });

  it('rejects malformed times', () => {
    expect(() => normalizeTimeOfDay('25:00')).toThrow(BadRequestException);
    expect(() => normalizeTimeOfDay('9:5')).toThrow(BadRequestException);
    expect(() =>
      buildMedicationReminderSchedule({
        plan_type: MedicationPlanType.ONCE_DAILY,
        time_of_day: ['nope'],
        start_date: '2026-09-01',
      }),
    ).toThrow(BadRequestException);
    expect(normalizeTimeOfDay('08:30')).toBe('08:30:00');
    expect(normalizeTimeOfDay('08:30:05')).toBe('08:30:05');
  });

  it('validates dose quantities (positive number + unit)', () => {
    expect(() => validateDoseQuantity('2 قرص')).not.toThrow();
    expect(() => validateDoseQuantity('1.5 ml')).not.toThrow();
    expect(() => validateDoseQuantity(undefined)).not.toThrow();
    expect(() => validateDoseQuantity('0 قرص')).toThrow(BadRequestException);
    expect(() => validateDoseQuantity('-2 قرص')).toThrow(BadRequestException);
    expect(() => validateDoseQuantity('قرص 2')).toThrow(BadRequestException);
    expect(() => validateDoseQuantity('2')).toThrow(BadRequestException);
    expect(() => validateDoseQuantity('999999999999 قرص')).toThrow(
      BadRequestException,
    );
  });
});
