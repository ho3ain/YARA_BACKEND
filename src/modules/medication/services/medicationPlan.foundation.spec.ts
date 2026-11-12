import { BadRequestException } from '@nestjs/common';
import { Repository } from 'typeorm';
import { MedicationPlan } from '../../../entities/medication/medication-plan.entity';
import { Patient } from '../../../entities/user-profiles/patient.entity';
import {
  MedicationIntervalUnit,
  MedicationPlanType,
} from '../contracts/medication-plan-schedule.contract';
import { MedicationPlanService } from './medicationPlan.service';
import { PatientMedicationService } from './patientMedication.service';
import { MedicationPlanReminderSyncService } from './medicationPlanReminderSync.service';

describe('MedicationPlanService (schedule + reminder sync wiring)', () => {
  const makeDeps = () => {
    const repository = {
      create: jest.fn((value: MedicationPlan) => value),
      save: jest.fn((value: MedicationPlan) => Promise.resolve(value)),
      findOne: jest.fn().mockResolvedValue(null),
      delete: jest.fn().mockResolvedValue({ affected: 1 }),
    };
    const patientRepo = {
      findOne: jest
        .fn()
        .mockResolvedValue({ patient_id: 'p1', timezone: 'Asia/Tehran' }),
    };
    const patientMedicationService = {
      getPatientMedicationOrFail: jest
        .fn()
        .mockResolvedValue({ patient_medication_id: 'pm1' }),
    };
    const reminderSync = {
      sync: jest.fn().mockResolvedValue('r1'),
      cancelForPlan: jest.fn().mockResolvedValue(undefined),
    };
    const service = new MedicationPlanService(
      repository as unknown as Repository<MedicationPlan>,
      patientRepo as unknown as Repository<Patient>,
      patientMedicationService as unknown as PatientMedicationService,
      reminderSync as unknown as MedicationPlanReminderSyncService,
    );
    return {
      repository,
      patientRepo,
      patientMedicationService,
      reminderSync,
      service,
    };
  };

  it('creates a plan and links it to the reminder engine', async () => {
    const { service, reminderSync } = makeDeps();

    const result = await service.createMedicationPlan('p1', {
      patient_medication_id: 'pm1',
      plan_type: MedicationPlanType.ONCE_DAILY,
      time_of_day: ['08:00'],
    });

    expect(result.expected_at).toBeNull();
    expect(result.plan_type).toBe(MedicationPlanType.ONCE_DAILY);
    expect(result.start_date).toBeInstanceOf(Date);
    expect(reminderSync.sync).toHaveBeenCalledTimes(1);
    expect(reminderSync.sync).toHaveBeenCalledWith(
      expect.objectContaining({
        patient_medication_id: 'pm1',
        plan_type: 'once_daily',
        time_of_day: ['08:00'],
      }),
      'p1',
      // Per-medication critical-reminder opt-in travels with the sync; a
      // plan whose patient-medication has not opted in passes `false`.
      false,
    );
  });

  it('updates a plan and re-syncs the reminder (stale cleanup)', async () => {
    const { service, reminderSync, repository } = makeDeps();
    const existingPlan = {
      plan_id: 'plan1',
      patient_medication_id: 'pm1',
      plan_type: MedicationPlanType.ONCE_DAILY,
      time_of_day: ['08:00:00'],
      start_date: new Date('2026-09-01T00:00:00Z'),
      quantity_per_dose: '1 قرص',
      end_date: null,
      condition: null,
      frequency_count: null,
      frequency_unit: null,
      specific_days: null,
      cycle_on_days: null,
      cycle_off_days: null,
    };
    repository.findOne.mockResolvedValue(existingPlan);

    await service.updateMedicationPlan('p1', 'plan1', {
      time_of_day: ['21:00'],
    });

    expect(reminderSync.sync).toHaveBeenCalledTimes(1);
    expect(
      (reminderSync.sync.mock.calls[0][0] as MedicationPlan).time_of_day,
    ).toEqual(['21:00']);
  });

  it('deleting a plan cancels its reminder (no future notifications)', async () => {
    const { service, reminderSync, repository } = makeDeps();
    repository.findOne.mockResolvedValue({
      plan_id: 'plan1',
      patient_medication_id: 'pm1',
    });

    await service.deleteMedicationPlan('p1', 'plan1');

    expect(reminderSync.cancelForPlan).toHaveBeenCalledWith('plan1');
  });

  it('rejects malformed times with a 400-class error', async () => {
    const { service } = makeDeps();
    await expect(
      service.createMedicationPlan('p1', {
        patient_medication_id: 'pm1',
        plan_type: MedicationPlanType.ONCE_DAILY,
        time_of_day: ['25:99'],
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('accepts a 21/7 cyclic schedule and rejects out-of-range phases', async () => {
    const { service } = makeDeps();
    const result = await service.createMedicationPlan('p1', {
      patient_medication_id: 'pm1',
      plan_type: MedicationPlanType.CYCLIC,
      time_of_day: ['09:00'],
      cycle_on_days: 21,
      cycle_off_days: 7,
    });
    expect(result.cycle_on_days).toBe(21);
    expect(result.cycle_off_days).toBe(7);

    await expect(
      service.createMedicationPlan('p1', {
        patient_medication_id: 'pm1',
        plan_type: MedicationPlanType.CYCLIC,
        time_of_day: ['09:00'],
        cycle_on_days: 0,
        cycle_off_days: 7,
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('rejects invalid dose quantities', async () => {
    const { service } = makeDeps();
    await expect(
      service.createMedicationPlan('p1', {
        patient_medication_id: 'pm1',
        plan_type: MedicationPlanType.ONCE_DAILY,
        time_of_day: ['09:00'],
        quantity_per_dose: '-2 قرص',
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('does not persist schedule fields from other plan types', async () => {
    const { service } = makeDeps();
    const result = await service.createMedicationPlan('p1', {
      patient_medication_id: 'pm1',
      plan_type: MedicationPlanType.ONCE_DAILY,
      time_of_day: ['09:15'],
      frequency_count: 8,
      frequency_unit: MedicationIntervalUnit.HOUR,
      specific_days: ['1'],
      cycle_on_days: 21,
      cycle_off_days: 7,
    });
    expect(result.frequency_count).toBeNull();
    expect(result.frequency_unit).toBeNull();
    expect(result.specific_days).toBeNull();
    expect(result.cycle_on_days).toBeNull();
    expect(result.cycle_off_days).toBeNull();
  });

  it('normalizes weekday aliases to ISO numeric strings', async () => {
    const { service } = makeDeps();
    const result = await service.createMedicationPlan('p1', {
      patient_medication_id: 'pm1',
      plan_type: MedicationPlanType.SPECIFIC_DAYS,
      time_of_day: ['09:15'],
      specific_days: ['FRI', 'mon', '3'],
    });
    expect(result.specific_days).toEqual(['1', '3', '5']);
  });
});
