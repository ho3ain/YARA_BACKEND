import { DataSource, EntityManager, Repository } from 'typeorm';
import { PatientAccessService } from '../../userProfile/services/patientAccess.service';
import { AuditService } from '../../audit/services/audit.service';
import { MeasurementDefinition } from '../../../entities/measurement/measurement-definition.entity';
import { MeasurementPlan } from '../../../entities/measurement/measurement-plan.entity';
import { Patient } from '../../../entities/user-profiles/patient.entity';
import { ReminderCoreService } from '../../reminder-core/services/reminderCore.service';
import { ReminderScheduleUtil } from '../../reminder-core/utils/reminderSchedule.util';
import { MeasurementValidationService } from './measurementValidation.service';
import { MeasurementFrequencyType } from '../enums/measurement-frequency-type.enum';
import { MeasurementPlanService } from './measurementPlan.service';
import { MeasurementSubjectService } from './measurementSubject.service';
import { MeasurementUnitConversionService } from './measurementUnitConversion.service';

const patient = { patient_id: 'p1', timezone: 'Asia/Tehran' } as Patient;

// Unit-only collaborators; transactional atomicity and locking are verified
// separately against a real PostgreSQL database in the HTTP E2E suite.
function transactionalDependencies(
  planRepo: unknown,
): [DataSource, PatientAccessService, AuditService] {
  const manager = { getRepository: () => planRepo } as unknown as EntityManager;
  const dataSource = {
    transaction: <T>(work: (m: EntityManager) => Promise<T>) => work(manager),
  } as unknown as DataSource;
  const access = {
    lockCurrentCaregiverAccess: jest.fn().mockResolvedValue('caregiver'),
  } as unknown as PatientAccessService;
  const audit = {
    log: jest.fn().mockResolvedValue(undefined),
  } as unknown as AuditService;
  return [dataSource, access, audit];
}

describe('MeasurementPlanService canonical ownership', () => {
  it('persists Patient subject and Actor separately and reuses Reminder contract', async () => {
    const planRepo = {
      create: jest.fn((value: MeasurementPlan) => value),
      save: jest.fn((value: MeasurementPlan) =>
        Promise.resolve({ ...value, id: 'plan1' }),
      ),
    };
    const reminder = { createReminder: jest.fn().mockResolvedValue({}) };
    const service = new MeasurementPlanService(
      planRepo as unknown as Repository<MeasurementPlan>,
      {
        findOne: jest.fn().mockResolvedValue({
          id: 'd1',
          is_active: true,
          supports_reminder: true,
        }),
      } as unknown as Repository<MeasurementDefinition>,
      {
        validateFrequency: jest.fn(),
      },
      {
        assertUnitAllowed: jest.fn(),
      } as unknown as MeasurementUnitConversionService,
      {
        validateLegacyRecipient: jest.fn(),
      } as unknown as MeasurementSubjectService,
      reminder as unknown as ReminderCoreService,
      ...transactionalDependencies(planRepo),
    );

    const result = await service.create('u1', patient, {
      patient_id: 'p1',
      measurement_definition_id: 'd1',
      frequency_type: MeasurementFrequencyType.DAILY,
      times_of_day: ['08:00'],
      selected_unit_code: 'kg',
      reminder_enabled: true,
      start_date: '2026-09-10',
    });

    expect(result.patient_id).toBe('p1');
    expect(result.created_by_user_id).toBe('u1');
    expect(result).toEqual(
      expect.objectContaining({ start_date: '2026-09-10' }),
    );
    expect(reminder.createReminder).toHaveBeenCalledWith(
      expect.objectContaining({
        patient_id: 'p1',
        created_by_user_id: 'u1',
        entity_type: 'measurement_plan',
        schedule_config: expect.objectContaining({
          start_at: '2026-09-10T00:00:00',
        }),
      }),
      expect.anything(),
    );
  });

  it('rejects the default reminder for a Definition that does not support reminders', async () => {
    const planRepo = {
      create: jest.fn((value: MeasurementPlan) => value),
      save: jest.fn(),
    };
    const reminder = { createReminder: jest.fn().mockResolvedValue({}) };
    const service = new MeasurementPlanService(
      planRepo as unknown as Repository<MeasurementPlan>,
      {
        findOne: jest.fn().mockResolvedValue({
          id: 'd-height',
          is_active: true,
          supports_reminder: false,
        }),
      } as unknown as Repository<MeasurementDefinition>,
      {
        validateFrequency: jest.fn(),
      },
      {
        assertUnitAllowed: jest.fn(),
      } as unknown as MeasurementUnitConversionService,
      {
        validateLegacyRecipient: jest.fn(),
      } as unknown as MeasurementSubjectService,
      reminder as unknown as ReminderCoreService,
      ...transactionalDependencies(planRepo),
    );

    await expect(
      service.create('u1', patient, {
        patient_id: 'p1',
        measurement_definition_id: 'd-height',
        frequency_type: MeasurementFrequencyType.DAILY,
        times_of_day: ['08:00'],
        selected_unit_code: 'cm',
      }),
    ).rejects.toThrow('Definition does not support reminders');
    expect(planRepo.save).not.toHaveBeenCalled();
    expect(reminder.createReminder).not.toHaveBeenCalled();
  });
  it('converts API Sunday 0 to ISO Sunday 7 and produces the right day', async () => {
    const planRepo = {
      create: jest.fn((v: MeasurementPlan) => v),
      save: jest.fn((v: MeasurementPlan) =>
        Promise.resolve({ ...v, id: 'p1' }),
      ),
    };
    const reminder = { createReminder: jest.fn().mockResolvedValue({}) };
    const service = new MeasurementPlanService(
      planRepo as unknown as Repository<MeasurementPlan>,
      {
        findOne: jest.fn().mockResolvedValue({
          id: 'd1',
          is_active: true,
          supports_reminder: true,
        }),
      } as unknown as Repository<MeasurementDefinition>,
      new MeasurementValidationService(),
      {
        assertUnitAllowed: jest.fn(),
      } as unknown as MeasurementUnitConversionService,
      {
        validateLegacyRecipient: jest.fn(),
      } as unknown as MeasurementSubjectService,
      reminder as unknown as ReminderCoreService,
      ...transactionalDependencies(planRepo),
    );
    const saved = await service.create('u1', patient, {
      measurement_definition_id: 'd1',
      frequency_type: MeasurementFrequencyType.SPECIFIC_WEEKDAYS,
      week_days: [0],
      times_of_day: ['08:00'],
      selected_unit_code: 'kg',
      start_date: '2026-09-01',
    });
    expect(saved.week_days).toEqual([0]);
    const input = reminder.createReminder.mock.calls[0][0].schedule_config;
    expect(input.week_days).toEqual([7]);
    const occurrences = ReminderScheduleUtil.generateOccurrences(
      input,
      'Asia/Tehran',
      new Date('2026-09-05T00:00:00Z'),
      new Date('2026-09-07T00:00:00Z'),
    );
    expect(occurrences.map((d) => d.toISOString())).toEqual([
      '2026-09-06T04:30:00.000Z',
    ]);
  });

  it('rejects invalid reminder schedules before creating a plan', async () => {
    const planRepo = {
      create: jest.fn((v: MeasurementPlan) => v),
      save: jest.fn(),
    };
    const reminder = { createReminder: jest.fn() };
    const service = new MeasurementPlanService(
      planRepo as unknown as Repository<MeasurementPlan>,
      {
        findOne: jest.fn().mockResolvedValue({
          id: 'd1',
          is_active: true,
          supports_reminder: true,
        }),
      } as unknown as Repository<MeasurementDefinition>,
      new MeasurementValidationService(),
      {
        assertUnitAllowed: jest.fn(),
      } as unknown as MeasurementUnitConversionService,
      {
        validateLegacyRecipient: jest.fn(),
      } as unknown as MeasurementSubjectService,
      reminder as unknown as ReminderCoreService,
      ...transactionalDependencies(planRepo),
    );
    for (const input of [
      {
        frequency_type: MeasurementFrequencyType.SPECIFIC_WEEKDAYS,
        week_days: [0],
        times_of_day: [],
      },
      {
        frequency_type: MeasurementFrequencyType.DAILY,
        times_of_day: ['25:70'],
      },
      {
        frequency_type: MeasurementFrequencyType.EVERY_X_DAYS,
        every_x_days: 2,
        times_of_day: ['invalid'],
      },
    ]) {
      await expect(
        service.create('u1', patient, {
          measurement_definition_id: 'd1',
          selected_unit_code: 'kg',
          ...input,
        }),
      ).rejects.toThrow();
    }
    expect(planRepo.save).not.toHaveBeenCalled();
    expect(reminder.createReminder).not.toHaveBeenCalled();
  });
  it('creates an as-needed measurement plan without creating a reminder', async () => {
    const planRepo = {
      create: jest.fn((v: MeasurementPlan) => v),
      save: jest.fn((v: MeasurementPlan) =>
        Promise.resolve({ ...v, id: 'p1' }),
      ),
    };
    const reminder = { createReminder: jest.fn() };
    const service = new MeasurementPlanService(
      planRepo as unknown as Repository<MeasurementPlan>,
      {
        findOne: jest.fn().mockResolvedValue({
          id: 'd1',
          is_active: true,
          supports_reminder: false,
        }),
      } as unknown as Repository<MeasurementDefinition>,
      new MeasurementValidationService(),
      {
        assertUnitAllowed: jest.fn(),
      } as unknown as MeasurementUnitConversionService,
      {
        validateLegacyRecipient: jest.fn(),
      } as unknown as MeasurementSubjectService,
      reminder as unknown as ReminderCoreService,
      ...transactionalDependencies(planRepo),
    );
    const plan = await service.create('u1', patient, {
      measurement_definition_id: 'd1',
      selected_unit_code: 'kg',
      frequency_type: MeasurementFrequencyType.AS_NEEDED,
      reminder_enabled: false,
    });
    expect(plan.reminder_enabled).toBe(false);
    expect(reminder.createReminder).not.toHaveBeenCalled();
  });
  it('persists multiple wall-clock times on every X days, preserving the calendar anchor', async () => {
    const planRepo = {
      create: jest.fn((v: MeasurementPlan) => v),
      save: jest.fn((v: MeasurementPlan) =>
        Promise.resolve({ ...v, id: 'p1' }),
      ),
    };
    const reminder = { createReminder: jest.fn().mockResolvedValue({}) };
    const service = new MeasurementPlanService(
      planRepo as unknown as Repository<MeasurementPlan>,
      {
        findOne: jest.fn().mockResolvedValue({
          id: 'd1',
          is_active: true,
          supports_reminder: true,
        }),
      } as unknown as Repository<MeasurementDefinition>,
      new MeasurementValidationService(),
      {
        assertUnitAllowed: jest.fn(),
      } as unknown as MeasurementUnitConversionService,
      {
        validateLegacyRecipient: jest.fn(),
      } as unknown as MeasurementSubjectService,
      reminder as unknown as ReminderCoreService,
      ...transactionalDependencies(planRepo),
    );
    await service.create('u1', patient, {
      measurement_definition_id: 'd1',
      selected_unit_code: 'kg',
      frequency_type: MeasurementFrequencyType.EVERY_X_DAYS,
      every_x_days: 2,
      times_of_day: ['20:00', '08:00'],
      start_date: '2026-09-01',
    });
    const config = reminder.createReminder.mock.calls[0][0].schedule_config;
    expect(config.interval_times).toEqual(['20:00', '08:00']);
    const occurrences = ReminderScheduleUtil.generateOccurrences(
      config,
      'Asia/Tehran',
      new Date('2026-08-31T20:30:00Z'),
      new Date('2026-09-03T20:30:00Z'),
    );
    expect(occurrences.map((d) => d.toISOString())).toEqual([
      '2026-09-01T04:30:00.000Z',
      '2026-09-01T16:30:00.000Z',
      '2026-09-03T04:30:00.000Z',
      '2026-09-03T16:30:00.000Z',
    ]);
  });
});
