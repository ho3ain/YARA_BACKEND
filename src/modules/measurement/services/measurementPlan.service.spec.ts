import { Repository } from 'typeorm';
import { MeasurementDefinition } from '../../../entities/measurement/measurement-definition.entity';
import { MeasurementPlan } from '../../../entities/measurement/measurement-plan.entity';
import { Patient } from '../../../entities/user-profiles/patient.entity';
import { ReminderCoreService } from '../../reminder-core/services/reminderCore.service';
import { MeasurementFrequencyType } from '../enums/measurement-frequency-type.enum';
import { MeasurementPlanService } from './measurementPlan.service';
import { MeasurementSubjectService } from './measurementSubject.service';
import { MeasurementUnitConversionService } from './measurementUnitConversion.service';

const patient = { patient_id: 'p1', timezone: 'Asia/Tehran' } as Patient;

describe('MeasurementPlanService canonical ownership', () => {
  it('persists Patient subject and Actor separately and reuses Reminder contract', async () => {
    const planRepo = {
      create: jest.fn((value: MeasurementPlan) => value),
      save: jest.fn((value: MeasurementPlan) =>
        Promise.resolve({ id: 'plan1', ...value }),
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
});
