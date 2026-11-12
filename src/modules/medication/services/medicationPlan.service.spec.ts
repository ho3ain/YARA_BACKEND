import { Test, TestingModule } from '@nestjs/testing';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { getRepositoryToken } from '@nestjs/typeorm';

import { MedicationPlanService } from './medicationPlan.service';
import { PatientMedicationService } from './patientMedication.service';
import { MedicationPlanReminderSyncService } from './medicationPlanReminderSync.service';
import { Patient } from '../../../entities/user-profiles/patient.entity';
// RELEASE-VERIFICATION TEST-01: providers added for collaborators the service
// constructor gained after this spec was written; without them Nest could not
// construct the service and every case in the file was dead. Mocks cover exactly
// the methods the service invokes.

import { MedicationPlan } from '../../../entities/medication/medication-plan.entity';
import { PatientMedication } from '../../../entities/medication/patient-medication.entity';

import {
  createMockQueryBuilder,
  createMockRepository,
  MockRepository,
} from '../test-utils/mock-repository';
import { MedicationPlanType } from '../contracts/medication-plan-schedule.contract';

describe('MedicationPlanService', () => {
  let service: MedicationPlanService;

  let planRepo: MockRepository<MedicationPlan>;
  let patientMedicationRepo: MockRepository<PatientMedication>;
  let patientRepo: MockRepository<Patient>;
  let patientMedicationService: { getPatientMedicationOrFail: jest.Mock };
  let reminderSync: { sync: jest.Mock; cancelForPlan: jest.Mock };

  const patientId = '11111111-1111-1111-1111-111111111111';
  const patientMedicationId = '22222222-2222-2222-2222-222222222222';
  const planId = '33333333-3333-3333-3333-333333333333';

  beforeEach(async () => {
    planRepo = createMockRepository();
    patientMedicationRepo = createMockRepository();
    patientRepo = createMockRepository();
    patientRepo.findOne.mockResolvedValue({
      patient_id: patientId,
      timezone: 'Asia/Tehran',
    });

    patientMedicationService = {
      getPatientMedicationOrFail: jest.fn().mockResolvedValue({
        patient_medication_id: patientMedicationId,
        patient_id: patientId,
        is_active: true,
      }),
    };
    reminderSync = {
      sync: jest.fn().mockResolvedValue(undefined),
      cancelForPlan: jest.fn().mockResolvedValue(undefined),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        MedicationPlanService,
        {
          provide: getRepositoryToken(MedicationPlan),
          useValue: planRepo,
        },
        {
          provide: getRepositoryToken(PatientMedication),
          useValue: patientMedicationRepo,
        },
        { provide: getRepositoryToken(Patient), useValue: patientRepo },
        {
          provide: PatientMedicationService,
          useValue: patientMedicationService,
        },
        {
          provide: MedicationPlanReminderSyncService,
          useValue: reminderSync,
        },
      ],
    }).compile();

    service = module.get<MedicationPlanService>(MedicationPlanService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  /**
   * RELEASE-VERIFICATION TEST-01 (plan contract realignment).
   *
   * The original fixtures used a `times`/`frequency` schedule shape and an `id`
   * primary key. MedicationPlan's real primary key is `plan_id`, and the
   * schedule is normalised through normalizeSchedule() from
   * plan_type / frequency_unit / frequency_count / specific_days / time_of_day /
   * cycle_on_days / quantity_per_dose. Reads in listMedicationPlans() go
   * through a QueryBuilder with joins, not repo.find(). Fixtures and
   * expectations below match the real service contract, and the reminder-sync
   * side effects (which are what actually generate dose notifications) are now
   * asserted instead of being ignored.
   */
  const buildPlan = (overrides: Partial<Record<string, unknown>> = {}) =>
    ({
      plan_id: planId,
      patient_medication_id: patientMedicationId,
      plan_type: MedicationPlanType.ONCE_DAILY,
      frequency_count: null,
      frequency_unit: null,
      specific_days: null,
      time_of_day: ['08:00'],
      cycle_on_days: null,
      quantity_per_dose: '1 tablet',
      start_date: new Date('2026-01-15T00:00:00Z'),
      end_date: null,
      condition: null,
      expected_at: null,
      ...overrides,
    }) as any;

  describe('listMedicationPlans', () => {
    it('should list medication plans for patient via the joined query', async () => {
      const qb = createMockQueryBuilder();
      qb.getMany.mockResolvedValue([buildPlan()]);
      planRepo.createQueryBuilder.mockReturnValue(qb);

      const result = await service.listMedicationPlans(patientId);

      expect(planRepo.createQueryBuilder).toHaveBeenCalledWith('plan');
      expect(qb.leftJoinAndSelect).toHaveBeenCalledWith(
        'plan.patient_medication',
        'pm',
      );
      expect(qb.leftJoinAndSelect).toHaveBeenCalledWith('pm.medication', 'med');
      // Ownership is enforced in SQL: plans are scoped to the caller's patient.
      expect(qb.where).toHaveBeenCalledWith('pm.patient_id = :patientId', {
        patientId,
      });
      expect(result).toHaveLength(1);
      expect(result[0].plan_id).toBe(planId);
    });
  });

  describe('createMedicationPlan', () => {
    it('should throw BadRequestException when the schedule is unusable', async () => {
      // No plan_type: normalizeSchedule rejects before any persistence.
      await expect(
        service.createMedicationPlan(patientId, {} as any),
      ).rejects.toBeInstanceOf(BadRequestException);

      await expect(
        service.createMedicationPlan(patientId, {
          patient_medication_id: patientMedicationId,
          plan_type: 'not_a_plan_type',
        } as any),
      ).rejects.toBeInstanceOf(BadRequestException);

      expect(planRepo.save).not.toHaveBeenCalled();
      expect(reminderSync.sync).not.toHaveBeenCalled();
    });

    it('should throw NotFoundException when patient medication does not exist', async () => {
      patientMedicationService.getPatientMedicationOrFail.mockRejectedValueOnce(
        new NotFoundException('Patient medication not found'),
      );

      await expect(
        service.createMedicationPlan(patientId, {
          patient_medication_id: patientMedicationId,
          plan_type: MedicationPlanType.ONCE_DAILY,
          time_of_day: ['08:00'],
        } as any),
      ).rejects.toBeInstanceOf(NotFoundException);

      expect(planRepo.save).not.toHaveBeenCalled();
    });

    it('should create a plan, normalise the schedule and sync reminders', async () => {
      const saved = buildPlan();
      planRepo.create.mockImplementation((e: any) => e);
      planRepo.save.mockResolvedValue(saved);

      const result = await service.createMedicationPlan(patientId, {
        patient_medication_id: patientMedicationId,
        plan_type: MedicationPlanType.TWICE_DAILY,
        time_of_day: ['08:00', '20:00'],
        start_date: '2026-01-15',
      });

      const createArg = planRepo.create.mock.calls[0][0];
      expect(createArg.patient_medication_id).toBe(patientMedicationId);
      expect(createArg.plan_type).toBe(MedicationPlanType.TWICE_DAILY);
      expect(createArg.time_of_day).toEqual(['08:00', '20:00']);
      expect(createArg.start_date).toEqual(new Date('2026-01-15T00:00:00Z'));
      // expected_at is derived by the reminder engine, never persisted inline.
      expect(createArg.expected_at).toBeNull();

      expect(planRepo.save).toHaveBeenCalled();
      expect(reminderSync.sync).toHaveBeenCalledWith(saved, patientId, false);
      expect(result.plan_id).toBe(planId);
    });

    it('replays an offline-first client_id to the original plan and repairs reminder sync', async () => {
      const clientId = '55555555-5555-5555-5555-555555555555';
      const existing = buildPlan({ client_id: clientId });
      planRepo.findOne.mockResolvedValue(existing);

      const result = await service.createMedicationPlan(patientId, {
        client_id: clientId,
        patient_medication_id: patientMedicationId,
        plan_type: MedicationPlanType.ONCE_DAILY,
        time_of_day: ['08:00'],
        start_date: '2026-01-15',
      });

      expect(planRepo.findOne).toHaveBeenCalledWith({
        where: { client_id: clientId },
      });
      expect(result).toBe(existing);
      expect(planRepo.save).not.toHaveBeenCalled();
      expect(reminderSync.sync).toHaveBeenCalledWith(
        existing,
        patientId,
        false,
      );
    });

    it('rejects a client_id already attached to another patient medication', async () => {
      const clientId = '55555555-5555-5555-5555-555555555555';
      planRepo.findOne.mockResolvedValue(
        buildPlan({
          client_id: clientId,
          patient_medication_id: '44444444-4444-4444-4444-444444444444',
        }),
      );

      await expect(
        service.createMedicationPlan(patientId, {
          client_id: clientId,
          patient_medication_id: patientMedicationId,
          plan_type: MedicationPlanType.ONCE_DAILY,
          time_of_day: ['08:00'],
        } as any),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(planRepo.save).not.toHaveBeenCalled();
    });

    it('rejects an end_date before start_date before persistence', async () => {
      await expect(
        service.createMedicationPlan(patientId, {
          patient_medication_id: patientMedicationId,
          plan_type: MedicationPlanType.ONCE_DAILY,
          time_of_day: ['08:00'],
          start_date: '2026-01-15',
          end_date: '2026-01-14',
        } as any),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(planRepo.save).not.toHaveBeenCalled();
      expect(reminderSync.sync).not.toHaveBeenCalled();
    });

    it('should fall back to the patient timezone date when start_date is omitted', async () => {
      patientRepo.findOne.mockResolvedValue({
        patient_id: patientId,
        timezone: 'Asia/Tehran',
      });
      planRepo.create.mockImplementation((e: any) => e);
      planRepo.save.mockResolvedValue(buildPlan());

      await service.createMedicationPlan(patientId, {
        patient_medication_id: patientMedicationId,
        plan_type: MedicationPlanType.ONCE_DAILY,
        // once_daily requires exactly one time of day (schedule contract).
        time_of_day: ['08:00'],
      });

      expect(patientRepo.findOne).toHaveBeenCalledWith({
        where: { patient_id: patientId },
        select: ['patient_id', 'timezone'],
      });
      const start = planRepo.create.mock.calls[0][0].start_date;
      expect(start).toBeInstanceOf(Date);
      expect(Number.isNaN(start.getTime())).toBe(false);
    });
  });

  describe('updateMedicationPlan', () => {
    it('should update the plan and re-sync reminders', async () => {
      const existing = buildPlan();
      planRepo.findOne.mockResolvedValue(existing);
      planRepo.save.mockImplementation(async (e: any) => e);

      const result = await service.updateMedicationPlan(patientId, planId, {
        plan_type: MedicationPlanType.ONCE_DAILY,
        time_of_day: ['09:00'],
        quantity_per_dose: '2 tablets',
      });

      expect(planRepo.findOne).toHaveBeenCalledWith({
        where: { plan_id: planId },
      });
      expect(result.time_of_day).toEqual(['09:00']);
      expect(reminderSync.sync).toHaveBeenCalledWith(result, patientId, false);
    });

    it('should validate ownership of a reassigned patient_medication_id', async () => {
      planRepo.findOne.mockResolvedValue(buildPlan());
      planRepo.save.mockImplementation(async (e: any) => e);
      const otherMedicationId = '44444444-4444-4444-4444-444444444444';

      await service.updateMedicationPlan(patientId, planId, {
        patient_medication_id: otherMedicationId,
        plan_type: MedicationPlanType.ONCE_DAILY,
        time_of_day: ['08:00'],
      });

      // Both the current and the target medication are checked against patientId.
      expect(
        patientMedicationService.getPatientMedicationOrFail,
      ).toHaveBeenCalledWith(patientId, patientMedicationId);
      expect(
        patientMedicationService.getPatientMedicationOrFail,
      ).toHaveBeenCalledWith(patientId, otherMedicationId);
      expect(planRepo.save).toHaveBeenCalled();
    });

    it('should reject a schedule that violates the plan-type time contract', async () => {
      // once_daily must carry exactly one time; two is a caller error.
      await expect(
        service.createMedicationPlan(patientId, {
          patient_medication_id: patientMedicationId,
          plan_type: MedicationPlanType.ONCE_DAILY,
          time_of_day: ['08:00', '20:00'],
        } as any),
      ).rejects.toBeInstanceOf(BadRequestException);

      expect(planRepo.save).not.toHaveBeenCalled();
      expect(reminderSync.sync).not.toHaveBeenCalled();
    });

    it('should reject a dose quantity without a unit', async () => {
      await expect(
        service.createMedicationPlan(patientId, {
          patient_medication_id: patientMedicationId,
          plan_type: MedicationPlanType.ONCE_DAILY,
          time_of_day: ['08:00'],
          quantity_per_dose: '2',
        } as any),
      ).rejects.toBeInstanceOf(BadRequestException);

      expect(planRepo.save).not.toHaveBeenCalled();
    });

    it('should throw NotFoundException when plan does not exist', async () => {
      planRepo.findOne.mockResolvedValue(null);

      await expect(
        service.updateMedicationPlan(patientId, planId, {
          plan_type: MedicationPlanType.ONCE_DAILY,
          time_of_day: ['09:00'],
        } as any),
      ).rejects.toBeInstanceOf(NotFoundException);

      expect(planRepo.save).not.toHaveBeenCalled();
      expect(reminderSync.sync).not.toHaveBeenCalled();
    });

    it('persists configured weekend days/times and passes the critical context to reminder sync', async () => {
      patientMedicationService.getPatientMedicationOrFail.mockResolvedValue({
        patient_medication_id: patientMedicationId,
        patient_id: patientId,
        is_active: true,
        critical_reminder_enabled: true,
      });
      planRepo.findOne.mockResolvedValue(buildPlan());
      planRepo.save.mockImplementation(async (e: any) => e);

      const result = await service.updateMedicationPlan(patientId, planId, {
        plan_type: MedicationPlanType.ONCE_DAILY,
        time_of_day: ['08:00'],
        weekend_days: ['5', '6'],
        weekend_time_of_day: ['10:00'],
      });

      expect(result.weekend_days).toEqual(['5', '6']);
      expect(result.weekend_time_of_day).toEqual(['10:00']);
      expect(reminderSync.sync).toHaveBeenCalledWith(result, patientId, true);
    });

    it('explicit end_date: null clears a previously bounded plan', async () => {
      planRepo.findOne.mockResolvedValue(
        buildPlan({ end_date: new Date('2026-12-31T00:00:00Z') }),
      );
      planRepo.save.mockImplementation(async (e: any) => e);

      const result = await service.updateMedicationPlan(patientId, planId, {
        plan_type: MedicationPlanType.ONCE_DAILY,
        time_of_day: ['08:00'],
        end_date: null,
      });

      expect(result.end_date).toBeNull();
    });

    it('switching to an interval plan clears an inherited weekend override', async () => {
      planRepo.findOne.mockResolvedValue(
        buildPlan({
          weekend_days: ['5'],
          weekend_time_of_day: ['10:00'],
        }),
      );
      planRepo.save.mockImplementation(async (e: any) => e);

      const result = await service.updateMedicationPlan(patientId, planId, {
        plan_type: MedicationPlanType.INTERVAL,
        frequency_count: 8,
        frequency_unit: 'hour',
        time_of_day: ['08:00'],
      } as any);

      expect(result.weekend_days).toBeNull();
      expect(result.weekend_time_of_day).toBeNull();
    });

    it('rejects a stale expected_updated_at with 409 and does not save or sync', async () => {
      planRepo.findOne.mockResolvedValue(
        buildPlan({ updated_at: new Date('2026-09-02T00:00:00Z') }),
      );

      await expect(
        service.updateMedicationPlan(patientId, planId, {
          plan_type: MedicationPlanType.ONCE_DAILY,
          time_of_day: ['08:00'],
          expected_updated_at: '2026-09-01T00:00:00Z',
        } as any),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(planRepo.save).not.toHaveBeenCalled();
      expect(reminderSync.sync).not.toHaveBeenCalled();
    });

    it('should not persist when the reassigned medication is not owned by the patient', async () => {
      planRepo.findOne.mockResolvedValue(buildPlan());
      patientMedicationService.getPatientMedicationOrFail
        .mockResolvedValueOnce(buildPlan())
        .mockRejectedValueOnce(
          new NotFoundException('Patient medication not found'),
        );

      await expect(
        service.updateMedicationPlan(patientId, planId, {
          patient_medication_id: '44444444-4444-4444-4444-444444444444',
          plan_type: MedicationPlanType.ONCE_DAILY,
        } as any),
      ).rejects.toBeInstanceOf(NotFoundException);

      expect(planRepo.save).not.toHaveBeenCalled();
    });
  });

  describe('deleteMedicationPlan', () => {
    it('should delete the plan and cancel its reminders', async () => {
      planRepo.findOne.mockResolvedValue(buildPlan());
      planRepo.delete.mockResolvedValue({ affected: 1 });

      const result = await service.deleteMedicationPlan(patientId, planId);

      // delete() is called with the plan_id criterion, not a bare id.
      expect(planRepo.delete).toHaveBeenCalledWith({ plan_id: planId });
      expect(reminderSync.cancelForPlan).toHaveBeenCalledWith(planId);
      expect(result).toEqual({ deleted: true });
    });

    it('should throw NotFoundException when plan does not exist', async () => {
      planRepo.findOne.mockResolvedValue(null);

      await expect(
        service.deleteMedicationPlan(patientId, planId),
      ).rejects.toBeInstanceOf(NotFoundException);

      expect(planRepo.delete).not.toHaveBeenCalled();
      expect(reminderSync.cancelForPlan).not.toHaveBeenCalled();
    });

    it('should leave future reminders cancelled even though delete is not transactional', async () => {
      planRepo.findOne.mockResolvedValue(buildPlan());
      planRepo.delete.mockResolvedValue({ affected: 1 });

      await service.deleteMedicationPlan(patientId, planId);

      expect(reminderSync.sync).not.toHaveBeenCalled();
      expect(reminderSync.cancelForPlan).toHaveBeenCalledTimes(1);
    });
  });
});
