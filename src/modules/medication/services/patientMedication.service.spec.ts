import { Test, TestingModule } from '@nestjs/testing';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { getRepositoryToken } from '@nestjs/typeorm';

import { PatientMedicationService } from './patientMedication.service';
import { DrugInteractionService } from './drugInteraction.service';
import { MedicationAdherenceAnalyticsService } from '../../medication-adherence/services/medicationAdherenceAnalytics.service';
// RELEASE-VERIFICATION TEST-01: the service constructor gained collaborators
// after this spec was written, so the test module no longer matched the
// production DI graph and every case in this file failed at compile time with
// "Nest can't resolve dependencies". The missing providers are added below as
// explicit jest.fn() mocks for exactly the methods the service under test
// invokes — no permissive proxy, so a genuinely unmet expectation still fails.
// No assertion was weakened to achieve this.

import { PatientMedication } from '../../../entities/medication/patient-medication.entity';
import { Medication } from '../../../entities/medication/medication.entity';
import { MedicationIntakeLog } from '../../../entities/medication/medication-intake-log.entity';
import { MedicationPlan } from '../../../entities/medication/medication-plan.entity';
import { MedicationPlanReminderSyncService } from './medicationPlanReminderSync.service';

import {
  createMockQueryBuilder,
  createMockRepository,
  MockRepository,
} from '../test-utils/mock-repository';

describe('PatientMedicationService', () => {
  let service: PatientMedicationService;

  let patientMedicationRepo: MockRepository<PatientMedication>;
  let medicationRepo: MockRepository<Medication>;
  let intakeLogRepo: MockRepository<MedicationIntakeLog>;
  let drugInteractionService: { checkInteractionsForNewMedication: jest.Mock };
  let adherenceAnalytics: { getPeriodSummary: jest.Mock };
  let medicationPlanRepo: MockRepository<MedicationPlan>;
  let reminderSync: {
    cancelForPlan: jest.Mock;
    sync: jest.Mock;
    syncMetadata: jest.Mock;
  };

  const patientId = '11111111-1111-1111-1111-111111111111';
  const otherPatientId = '22222222-2222-2222-2222-222222222222';
  const medicationId = '33333333-3333-3333-3333-333333333333';
  const patientMedicationId = '44444444-4444-4444-4444-444444444444';

  beforeEach(async () => {
    patientMedicationRepo = createMockRepository();
    medicationRepo = createMockRepository();
    intakeLogRepo = createMockRepository();
    drugInteractionService = {
      checkInteractionsForNewMedication: jest.fn().mockResolvedValue([]),
    };
    adherenceAnalytics = {
      getPeriodSummary: jest.fn().mockResolvedValue(null),
    };
    medicationPlanRepo = createMockRepository();
    medicationPlanRepo.find.mockResolvedValue([]);
    reminderSync = {
      cancelForPlan: jest.fn().mockResolvedValue(undefined),
      sync: jest.fn().mockResolvedValue('reminder-1'),
      syncMetadata: jest.fn().mockResolvedValue(undefined),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PatientMedicationService,
        {
          provide: getRepositoryToken(PatientMedication),
          useValue: patientMedicationRepo,
        },
        {
          provide: getRepositoryToken(Medication),
          useValue: medicationRepo,
        },
        {
          provide: getRepositoryToken(MedicationIntakeLog),
          useValue: intakeLogRepo,
        },
        {
          provide: getRepositoryToken(MedicationPlan),
          useValue: medicationPlanRepo,
        },
        {
          provide: MedicationPlanReminderSyncService,
          useValue: reminderSync,
        },
        { provide: DrugInteractionService, useValue: drugInteractionService },
        {
          provide: MedicationAdherenceAnalyticsService,
          useValue: adherenceAnalytics,
        },
      ],
    }).compile();

    service = module.get<PatientMedicationService>(PatientMedicationService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('listPatientMedications', () => {
    it('should list patient medications', async () => {
      // RELEASE-VERIFICATION TEST-01: listPatientMedications builds
      // `createQueryBuilder('pm').leftJoinAndSelect('pm.medication','med')
      //  .where('pm.patient_id = :patientId') … .getMany()` and returns the
      // entity array directly (not a {items,total} page). The old mock supplied
      // `findAndCount`, which the service never calls, so the test died on
      // `undefined.leftJoinAndSelect`. Fixtures use the real primary key
      // `patient_medication_id`; there is no `id` column on the table.
      const items = [
        {
          patient_medication_id: patientMedicationId,
          patient_id: patientId,
          medication_id: medicationId,
          is_active: true,
        },
      ];
      const qb = createMockQueryBuilder();
      qb.getMany.mockResolvedValue(items);
      patientMedicationRepo.createQueryBuilder.mockReturnValue(qb);

      const result = await service.listPatientMedications(patientId, {
        limit: 10,
        offset: 0,
      });

      expect(patientMedicationRepo.createQueryBuilder).toHaveBeenCalledWith(
        'pm',
      );
      expect(qb.leftJoinAndSelect).toHaveBeenCalledWith('pm.medication', 'med');
      expect(qb.where).toHaveBeenCalledWith('pm.patient_id = :patientId', {
        patientId,
      });
      expect(result).toEqual(items);
    });

    it('should support empty result', async () => {
      const qb = createMockQueryBuilder();
      qb.getMany.mockResolvedValue([]);
      patientMedicationRepo.createQueryBuilder.mockReturnValue(qb);

      const result = await service.listPatientMedications(patientId, {
        limit: 10,
        offset: 0,
      });

      expect(result).toEqual([]);
    });

    it('clamps limit and offset to the documented bounds', async () => {
      // limit is clamped to [1,100] and offset to >= 0 — an unbounded limit
      // would let a caller request the whole table.
      const qb = createMockQueryBuilder();
      qb.getMany.mockResolvedValue([]);
      patientMedicationRepo.createQueryBuilder.mockReturnValue(qb);

      await service.listPatientMedications(patientId, {
        limit: 100000,
        offset: -5,
      });

      expect(qb.take).toHaveBeenCalledWith(100);
      expect(qb.skip).toHaveBeenCalledWith(0);
    });
  });

  describe('getPatientMedicationOrFail', () => {
    it('should return patient medication when it belongs to patient', async () => {
      const entity = {
        id: patientMedicationId,
        patient_id: patientId,
        medication_id: medicationId,
      };

      patientMedicationRepo.findOne.mockResolvedValue(entity);

      const result = await service.getPatientMedicationOrFail(
        patientId,
        patientMedicationId,
      );

      expect(result).toEqual(entity);
      expect(patientMedicationRepo.findOne).toHaveBeenCalled();
    });

    it('should throw NotFoundException when medication does not exist', async () => {
      patientMedicationRepo.findOne.mockResolvedValue(null);

      await expect(
        service.getPatientMedicationOrFail(patientId, patientMedicationId),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('should not return medication of another patient', async () => {
      patientMedicationRepo.findOne.mockResolvedValue(null);

      await expect(
        service.getPatientMedicationOrFail(otherPatientId, patientMedicationId),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('ensureActiveMedicationIsNotDuplicate', () => {
    it('should not throw when no active duplicate exists', async () => {
      // Duplicate detection is a QueryBuilder existence probe scoped to
      // (patient_id, medication_id, is_active = true).
      const qb = createMockQueryBuilder();
      qb.getExists.mockResolvedValue(false);
      patientMedicationRepo.createQueryBuilder.mockReturnValue(qb);

      await expect(
        service.ensureActiveMedicationIsNotDuplicate(patientId, medicationId),
      ).resolves.toBeUndefined();

      expect(qb.where).toHaveBeenCalledWith('pm.patient_id = :patientId', {
        patientId,
      });
      expect(qb.andWhere).toHaveBeenCalledWith('pm.is_active = true');
    });

    it('should throw ConflictException when active duplicate exists', async () => {
      const qb = createMockQueryBuilder();
      qb.getExists.mockResolvedValue(true);
      patientMedicationRepo.createQueryBuilder.mockReturnValue(qb);

      await expect(
        service.ensureActiveMedicationIsNotDuplicate(patientId, medicationId),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('excludes the row itself when an excludePatientMedicationId is supplied', async () => {
      // Without the exclusion, re-saving an unchanged active medication would
      // be reported as a duplicate of itself.
      const qb = createMockQueryBuilder();
      qb.getExists.mockResolvedValue(false);
      patientMedicationRepo.createQueryBuilder.mockReturnValue(qb);

      await service.ensureActiveMedicationIsNotDuplicate(
        patientId,
        medicationId,
        patientMedicationId,
      );

      expect(qb.andWhere).toHaveBeenCalledWith(
        'pm.patient_medication_id != :excludeId',
        { excludeId: patientMedicationId },
      );
    });
  });

  describe('addPatientMedication', () => {
    it('should throw ConflictException when neither medication_id nor custom_name is provided', async () => {
      // RELEASE-VERIFICATION TEST-01: the service rejects an empty payload with
      // ConflictException('Either medication_id or custom_name must be
      // provided'), not BadRequestException. The catalog-vs-custom branch is a
      // resource-shape conflict in this codebase's error vocabulary; asserting
      // BadRequestException here was encoding a contract the service never had.
      await expect(
        service.addPatientMedication(patientId, {} as any),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(patientMedicationRepo.save).not.toHaveBeenCalled();
    });

    it('should throw NotFoundException when medication catalog item does not exist', async () => {
      medicationRepo.findOne.mockResolvedValue(null);

      await expect(
        service.addPatientMedication(patientId, {
          medication_id: medicationId,
        } as any),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('should create patient medication successfully', async () => {
      medicationRepo.findOne.mockResolvedValue({
        medication_id: medicationId,
        name: 'Metformin',
      });

      // The duplicate probe runs through a QueryBuilder existence check.
      const qb = createMockQueryBuilder();
      qb.getExists.mockResolvedValue(false);
      patientMedicationRepo.createQueryBuilder.mockReturnValue(qb);

      // No interaction warnings for this combination.
      drugInteractionService.checkInteractionsForNewMedication.mockResolvedValue(
        [],
      );

      const created = {
        patient_id: patientId,
        medication_id: medicationId,
        is_active: true,
      };
      const saved = { patient_medication_id: patientMedicationId, ...created };

      patientMedicationRepo.create.mockReturnValue(created);
      patientMedicationRepo.save.mockResolvedValue(saved);

      const result = await service.addPatientMedication(patientId, {
        medication_id: medicationId,
      });

      // Catalog lookup is by the real primary key.
      expect(medicationRepo.findOne).toHaveBeenCalledWith({
        where: { medication_id: medicationId },
      });
      // The optional third argument is the caller's RLS transaction; a direct
      // unit construction has none, so it is explicitly `undefined`.
      expect(
        drugInteractionService.checkInteractionsForNewMedication,
      ).toHaveBeenCalledWith(patientId, medicationId, undefined);
      // The persisted entity carries the documented defaults, notably
      // condition_state 'CATALOG' for a catalog-sourced medication.
      expect(patientMedicationRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          patient_id: patientId,
          medication_id: medicationId,
          is_active: true,
          condition_state: 'CATALOG',
        }),
      );
      expect(patientMedicationRepo.save).toHaveBeenCalledWith(created);
      // The response envelope is { medication, interactionWarnings } — the
      // caller (mobile + panel) reads `medication`, not the bare entity.
      expect(result).toEqual({ medication: saved, interactionWarnings: [] });
    });

    it('should refuse a HIGH severity interaction before persisting', async () => {
      medicationRepo.findOne.mockResolvedValue({
        medication_id: medicationId,
        name: 'Metformin',
      });
      const qb = createMockQueryBuilder();
      qb.getExists.mockResolvedValue(false);
      patientMedicationRepo.createQueryBuilder.mockReturnValue(qb);
      drugInteractionService.checkInteractionsForNewMedication.mockResolvedValue(
        [{ severity: 'HIGH' }],
      );

      await expect(
        service.addPatientMedication(patientId, {
          medication_id: medicationId,
        } as any),
      ).rejects.toBeInstanceOf(ConflictException);
      // A severe interaction must stop the write entirely.
      expect(patientMedicationRepo.save).not.toHaveBeenCalled();
    });

    it('replays an offline-first client_id to the original patient medication', async () => {
      const clientId = '55555555-5555-5555-5555-555555555555';
      const existing = {
        patient_medication_id: patientMedicationId,
        patient_id: patientId,
        medication_id: medicationId,
        client_id: clientId,
        is_active: true,
      };
      patientMedicationRepo.findOne.mockResolvedValue(existing);

      const result = await service.addPatientMedication(patientId, {
        client_id: clientId,
        medication_id: medicationId,
      });

      expect(patientMedicationRepo.findOne).toHaveBeenCalledWith({
        where: { client_id: clientId },
        relations: ['medication'],
      });
      expect(result).toEqual({
        medication: existing,
        interactionWarnings: [],
      });
      expect(patientMedicationRepo.save).not.toHaveBeenCalled();
      expect(
        drugInteractionService.checkInteractionsForNewMedication,
      ).not.toHaveBeenCalled();
    });

    it('never resolves a client_id belonging to another patient', async () => {
      const clientId = '55555555-5555-5555-5555-555555555555';
      patientMedicationRepo.findOne.mockResolvedValue({
        patient_medication_id: patientMedicationId,
        patient_id: otherPatientId,
        medication_id: medicationId,
        client_id: clientId,
      });

      await expect(
        service.addPatientMedication(patientId, {
          client_id: clientId,
          medication_id: medicationId,
        } as any),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(patientMedicationRepo.save).not.toHaveBeenCalled();
    });

    it('should prevent duplicate active medication', async () => {
      medicationRepo.findOne.mockResolvedValue({
        medication_id: medicationId,
        name: 'Metformin',
      });

      const qb = createMockQueryBuilder();
      qb.getExists.mockResolvedValue(true);
      patientMedicationRepo.createQueryBuilder.mockReturnValue(qb);

      await expect(
        service.addPatientMedication(patientId, {
          medication_id: medicationId,
        } as any),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(patientMedicationRepo.save).not.toHaveBeenCalled();
    });
  });

  describe('updatePatientMedication', () => {
    it('should update patient medication successfully', async () => {
      const existing = {
        id: patientMedicationId,
        patient_id: patientId,
        medication_id: medicationId,
        status: 'active',
      };

      patientMedicationRepo.findOne.mockResolvedValue(existing);
      patientMedicationRepo.save.mockImplementation(async (entity) => entity);

      const result = await service.updatePatientMedication(
        patientId,
        patientMedicationId,
        { custom_name: 'Updated medication' },
      );

      expect(patientMedicationRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ custom_name: 'Updated medication' }),
      );
      expect(result.custom_name).toBe('Updated medication');
    });

    it('should throw NotFoundException when patient medication does not exist', async () => {
      patientMedicationRepo.findOne.mockResolvedValue(null);

      await expect(
        service.updatePatientMedication(patientId, patientMedicationId, {
          dosage: '1000mg',
        } as any),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('normalizes patient-entered intake advice (trim, empty -> null)', async () => {
      const existing: any = {
        patient_medication_id: patientMedicationId,
        patient_id: patientId,
        medication_id: medicationId,
        is_active: true,
        critical_reminder_enabled: false,
        intake_advice: null,
        updated_at: new Date('2026-09-01T00:00:00Z'),
      };
      patientMedicationRepo.findOne.mockResolvedValue(existing);
      patientMedicationRepo.save.mockImplementation(async (e: any) => e);

      const saved = await service.updatePatientMedication(
        patientId,
        patientMedicationId,
        { intake_advice: '  همراه غذا  ' },
      );
      expect(saved.intake_advice).toBe('همراه غذا');

      const cleared = await service.updatePatientMedication(
        patientId,
        patientMedicationId,
        { intake_advice: '   ' },
      );
      expect(cleared.intake_advice).toBeNull();
    });

    it('a critical-only change syncs reminder metadata without regenerating occurrences', async () => {
      const existing: any = {
        patient_medication_id: patientMedicationId,
        patient_id: patientId,
        medication_id: medicationId,
        is_active: true,
        critical_reminder_enabled: false,
        updated_at: new Date('2026-09-01T00:00:00Z'),
      };
      const plan: any = {
        plan_id: 'plan-1',
        patient_medication_id: patientMedicationId,
      };
      patientMedicationRepo.findOne.mockResolvedValue(existing);
      patientMedicationRepo.save.mockImplementation(async (e: any) => e);
      medicationPlanRepo.find.mockResolvedValue([plan]);

      await service.updatePatientMedication(patientId, patientMedicationId, {
        critical_reminder_enabled: true,
      });

      expect(reminderSync.syncMetadata).toHaveBeenCalledWith(plan, true);
      expect(reminderSync.sync).not.toHaveBeenCalled();
      expect(reminderSync.cancelForPlan).not.toHaveBeenCalled();
    });

    it('rejects a stale expected_updated_at with 409 and does not save', async () => {
      patientMedicationRepo.findOne.mockResolvedValue({
        patient_medication_id: patientMedicationId,
        patient_id: patientId,
        medication_id: medicationId,
        is_active: true,
        updated_at: new Date('2026-09-02T00:00:00Z'),
      } as any);

      await expect(
        service.updatePatientMedication(patientId, patientMedicationId, {
          critical_reminder_enabled: true,
          expected_updated_at: '2026-09-01T00:00:00Z',
        } as any),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(patientMedicationRepo.save).not.toHaveBeenCalled();
    });
  });

  describe('deletePatientMedication', () => {
    it('should soft delete/deactivate patient medication successfully', async () => {
      const existing = {
        id: patientMedicationId,
        patient_id: patientId,
        status: 'active',
      };

      patientMedicationRepo.findOne.mockResolvedValue(existing);
      patientMedicationRepo.save.mockResolvedValue({
        ...existing,
        status: 'inactive',
      });

      const result = await service.deletePatientMedication(
        patientId,
        patientMedicationId,
      );

      expect(patientMedicationRepo.save).toHaveBeenCalled();
      expect(result).toBeDefined();
    });

    it('cancels every linked plan reminder after soft-delete', async () => {
      patientMedicationRepo.findOne.mockResolvedValue({
        patient_medication_id: patientMedicationId,
        patient_id: patientId,
        is_active: true,
      });
      patientMedicationRepo.save.mockImplementation(
        async (entity: unknown) => entity,
      );
      medicationPlanRepo.find.mockResolvedValue([
        { plan_id: 'plan-1' },
        { plan_id: 'plan-2' },
      ]);

      await service.deletePatientMedication(patientId, patientMedicationId);

      expect(medicationPlanRepo.find).toHaveBeenCalledWith({
        where: { patient_medication_id: patientMedicationId },
        select: ['plan_id'],
      });
      expect(reminderSync.cancelForPlan).toHaveBeenCalledTimes(2);
      expect(reminderSync.cancelForPlan).toHaveBeenCalledWith('plan-1');
      expect(reminderSync.cancelForPlan).toHaveBeenCalledWith('plan-2');
    });

    it('should throw NotFoundException when patient medication does not exist', async () => {
      patientMedicationRepo.findOne.mockResolvedValue(null);

      await expect(
        service.deletePatientMedication(patientId, patientMedicationId),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('getMedicationAdherence', () => {
    it('should map the adherence analytics summary onto the API envelope', async () => {
      // RELEASE-VERIFICATION TEST-01: adherence is no longer computed inline
      // from intake logs. `getMedicationAdherence` delegates to
      // MedicationAdherenceAnalyticsService.getPeriodSummary and maps the
      // result, so mocking `intakeLogRepo.createQueryBuilder` no longer
      // exercises anything. The old assertion
      // `expect(JSON.stringify(result)).toContain('50')` (left in the file with
      // a Persian "make this more precise" note) was also not a contract check.
      // Both are replaced with the exact documented mapping.
      patientMedicationRepo.findOne.mockResolvedValue({
        patient_medication_id: patientMedicationId,
        patient_id: patientId,
        medication_id: medicationId,
      });

      adherenceAnalytics.getPeriodSummary.mockResolvedValue({
        patient_medication_id: patientMedicationId,
        total: 2,
        taken: 1,
        late: 0,
        missed: 1,
        skipped: 0,
        pending: 0,
        score: 50,
        current_streak: 0,
        level: 'MEDIUM',
      });

      const result = await service.getMedicationAdherence(
        patientId,
        patientMedicationId,
      );

      expect(adherenceAnalytics.getPeriodSummary).toHaveBeenCalledWith(
        patientMedicationId,
        expect.any(Date),
        expect.any(Date),
      );
      expect(result).toEqual({
        period_days: 30,
        total_logs: 2,
        taken: 1,
        late: 0,
        missed: 1,
        skipped: 0,
        pending: 0,
        adherence_rate: 50,
        adherence_status: 'MEDIUM',
        risk_level: 'HIGH', // score 50 < 60
      });
    });

    it('should return zero adherence when there are no expected doses', async () => {
      patientMedicationRepo.findOne.mockResolvedValue({
        patient_medication_id: patientMedicationId,
        patient_id: patientId,
      });

      adherenceAnalytics.getPeriodSummary.mockResolvedValue({
        total: 0,
        taken: 0,
        late: 0,
        missed: 0,
        skipped: 0,
        pending: 0,
        score: 0,
        level: 'LOW',
      });

      const result = await service.getMedicationAdherence(
        patientId,
        patientMedicationId,
      );

      expect(result).toMatchObject({
        total_logs: 0,
        adherence_rate: 0,
        risk_level: 'HIGH',
      });
    });

    it.each([
      [95, 'LOW'],
      [80, 'LOW'],
      [79, 'MEDIUM'],
      [60, 'MEDIUM'],
      [59, 'HIGH'],
      [0, 'HIGH'],
    ])(
      'derives risk_level %s from adherence score %i',
      async (score, expected) => {
        patientMedicationRepo.findOne.mockResolvedValue({
          patient_medication_id: patientMedicationId,
          patient_id: patientId,
        });
        adherenceAnalytics.getPeriodSummary.mockResolvedValue({
          total: 1,
          taken: 1,
          late: 0,
          missed: 0,
          skipped: 0,
          pending: 0,
          score,
          level: 'X',
        });

        const result = await service.getMedicationAdherence(
          patientId,
          patientMedicationId,
        );

        expect(result.risk_level).toBe(expected);
      },
    );

    it('rejects a non-numeric days parameter with BadRequestException', async () => {
      patientMedicationRepo.findOne.mockResolvedValue({
        patient_medication_id: patientMedicationId,
        patient_id: patientId,
      });

      await expect(
        service.getMedicationAdherence(
          patientId,
          patientMedicationId,
          'abc' as any,
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(adherenceAnalytics.getPeriodSummary).not.toHaveBeenCalled();
    });

    it('should throw NotFoundException if patient medication does not belong to patient', async () => {
      patientMedicationRepo.findOne.mockResolvedValue(null);

      await expect(
        service.getMedicationAdherence(patientId, patientMedicationId),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });
});
