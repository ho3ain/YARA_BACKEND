import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException } from '@nestjs/common';
import { getRepositoryToken } from '@nestjs/typeorm';

import {
  canonicalMedicationPair,
  DrugInteractionService,
} from './drugInteraction.service';
import {
  DrugInteraction,
  DrugInteractionSeverity,
} from '../../../entities/medication/drug-interaction.entity';
import { PatientMedication } from '../../../entities/medication/patient-medication.entity';
import {
  createMockRepository,
  MockRepository,
} from '../test-utils/mock-repository';

/**
 * RELEASE-VERIFICATION TEST-01 (interaction contract realignment).
 *
 * Problems in the previous version of this spec:
 *
 *  1. It provided and mocked a `Medication` repository that is NOT a
 *     constructor dependency of DrugInteractionService, and asserted a
 *     NotFoundException that the service never throws — it does not look the
 *     candidate medication up at all. Existence of `newMedicationId` is
 *     validated upstream by PatientMedicationService.addPatientMedication
 *     before this check runs, so the guard is not missing, it is elsewhere.
 *     The case failed with a TypeError from the unmocked `find()`.
 *  2. "should return no interactions when patient has no active medications"
 *     asserted `JSON.stringify(result)` CONTAINED the substring "interaction"
 *     — the exact opposite of what the test name claims, and unsatisfiable for
 *     the `[]` the service correctly returns.
 *  3. Severity fixtures used lower-case `'high'`; the enum is
 *     `DrugInteractionSeverity.HIGH = 'HIGH'`.
 *
 * Coverage added for the parts that were untested and that the drug-safety
 * guarantee actually rests on: canonical pair ordering (which backs the
 * UQ_drug_interactions_canonical_pair unique index), the bidirectional lookup,
 * patient scoping / active-only filtering, self-exclusion and de-duplication of
 * the comparison set, and `createInteraction`.
 */
describe('DrugInteractionService', () => {
  let service: DrugInteractionService;

  let interactionRepo: MockRepository<DrugInteraction>;
  let patientMedicationRepo: MockRepository<PatientMedication>;

  const patientId = '11111111-1111-1111-1111-111111111111';
  const newMedicationId = '22222222-2222-2222-2222-222222222222';
  const existingMedicationId = '33333333-3333-3333-3333-333333333333';

  beforeEach(async () => {
    interactionRepo = createMockRepository();
    patientMedicationRepo = createMockRepository();
    interactionRepo.create.mockImplementation((e: any) => e);
    interactionRepo.save.mockImplementation(async (e: any) => e);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        DrugInteractionService,
        {
          provide: getRepositoryToken(DrugInteraction),
          useValue: interactionRepo,
        },
        {
          provide: getRepositoryToken(PatientMedication),
          useValue: patientMedicationRepo,
        },
      ],
    }).compile();

    service = module.get<DrugInteractionService>(DrugInteractionService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('canonicalMedicationPair', () => {
    it('orders the pair so the same two drugs always map to one row', () => {
      expect(canonicalMedicationPair('aaa', 'bbb')).toEqual(['aaa', 'bbb']);
      expect(canonicalMedicationPair('bbb', 'aaa')).toEqual(['aaa', 'bbb']);
    });

    it('rejects a medication interacting with itself', () => {
      expect(() => canonicalMedicationPair('aaa', 'aaa')).toThrow(
        BadRequestException,
      );
    });
  });

  describe('createInteraction', () => {
    it('persists the pair in canonical order regardless of argument order', async () => {
      await service.createInteraction({
        medication_a_id: existingMedicationId,
        medication_b_id: newMedicationId,
        severity: DrugInteractionSeverity.HIGH,
        description: 'Dangerous interaction',
      });

      // newMedicationId sorts before existingMedicationId, so it becomes A.
      expect(interactionRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          medication_a_id: newMedicationId,
          medication_b_id: existingMedicationId,
          severity: DrugInteractionSeverity.HIGH,
          description: 'Dangerous interaction',
        }),
      );
      expect(interactionRepo.save).toHaveBeenCalled();
    });

    it('refuses to create a self-interaction', async () => {
      await expect(
        service.createInteraction({
          medication_a_id: newMedicationId,
          medication_b_id: newMedicationId,
          severity: DrugInteractionSeverity.LOW,
        }),
      ).rejects.toBeInstanceOf(BadRequestException);

      expect(interactionRepo.save).not.toHaveBeenCalled();
    });
  });

  describe('checkInteractionsForNewMedication', () => {
    it('returns no interactions when the patient has no active medications', async () => {
      patientMedicationRepo.find.mockResolvedValue([]);

      const result = await service.checkInteractionsForNewMedication(
        patientId,
        newMedicationId,
      );

      // Empty list, not an error: nothing to compare against.
      expect(result).toEqual([]);
      // No point querying the interaction table with an empty IN() set.
      expect(interactionRepo.find).not.toHaveBeenCalled();
    });

    it('returns no interactions when the pair is not in the interaction table', async () => {
      patientMedicationRepo.find.mockResolvedValue([
        { medication_id: existingMedicationId },
      ] as any);
      interactionRepo.find.mockResolvedValue([]);

      const result = await service.checkInteractionsForNewMedication(
        patientId,
        newMedicationId,
      );

      expect(interactionRepo.find).toHaveBeenCalled();
      expect(result).toEqual([]);
    });

    it('returns the matching interaction with its real severity', async () => {
      patientMedicationRepo.find.mockResolvedValue([
        { medication_id: existingMedicationId },
      ] as any);
      const interaction = {
        id: 'interaction-id',
        medication_a_id: newMedicationId,
        medication_b_id: existingMedicationId,
        severity: DrugInteractionSeverity.HIGH,
        description: 'Dangerous interaction',
      };
      interactionRepo.find.mockResolvedValue([interaction] as any);

      const result = await service.checkInteractionsForNewMedication(
        patientId,
        newMedicationId,
      );

      expect(result).toHaveLength(1);
      expect(result[0].severity).toBe(DrugInteractionSeverity.HIGH);
    });

    it('scopes the comparison set to the requesting patient and active rows only', async () => {
      patientMedicationRepo.find.mockResolvedValue([]);

      await service.checkInteractionsForNewMedication(
        patientId,
        newMedicationId,
      );

      // Cross-patient leakage would silently widen the safety check.
      expect(patientMedicationRepo.find).toHaveBeenCalledWith({
        where: { patient_id: patientId, is_active: true },
        select: ['medication_id'],
      });
    });

    it('matches the interaction in either storage direction', async () => {
      patientMedicationRepo.find.mockResolvedValue([
        { medication_id: existingMedicationId },
      ] as any);
      interactionRepo.find.mockResolvedValue([]);

      await service.checkInteractionsForNewMedication(
        patientId,
        newMedicationId,
      );

      const arg = interactionRepo.find.mock.calls[0][0];
      // Rows may be stored as (new, existing) or (existing, new); both
      // orientations are probed, otherwise a real interaction could be missed.
      expect(arg.where).toHaveLength(2);

      const forward = arg.where[0];
      expect(forward.medication_a_id).toBe(newMedicationId);
      expect(forward.medication_b_id._value).toEqual([existingMedicationId]);

      const reverse = arg.where[1];
      expect(reverse.medication_b_id).toBe(newMedicationId);
      expect(reverse.medication_a_id._value).toEqual([existingMedicationId]);

      expect(arg.relations).toEqual(['medication_a', 'medication_b']);
    });

    it('excludes the candidate medication from its own comparison set', async () => {
      patientMedicationRepo.find.mockResolvedValue([
        { medication_id: newMedicationId },
        { medication_id: existingMedicationId },
      ] as any);
      interactionRepo.find.mockResolvedValue([]);

      await service.checkInteractionsForNewMedication(
        patientId,
        newMedicationId,
      );

      const arg = interactionRepo.find.mock.calls[0][0];
      const comparedIds = arg.where[0].medication_b_id._value as string[];
      expect(comparedIds).toEqual([existingMedicationId]);
      expect(comparedIds).not.toContain(newMedicationId);
    });

    it('de-duplicates repeated medications and ignores rows with no medication id', async () => {
      patientMedicationRepo.find.mockResolvedValue([
        { medication_id: existingMedicationId },
        { medication_id: existingMedicationId },
        { medication_id: null },
        { medication_id: undefined },
      ] as any);
      interactionRepo.find.mockResolvedValue([]);

      await service.checkInteractionsForNewMedication(
        patientId,
        newMedicationId,
      );

      const arg = interactionRepo.find.mock.calls[0][0];
      expect(arg.where[0].medication_b_id._value).toEqual([
        existingMedicationId,
      ]);
    });

    it('short-circuits when every active row is the candidate itself', async () => {
      patientMedicationRepo.find.mockResolvedValue([
        { medication_id: newMedicationId },
      ] as any);

      const result = await service.checkInteractionsForNewMedication(
        patientId,
        newMedicationId,
      );

      expect(result).toEqual([]);
      expect(interactionRepo.find).not.toHaveBeenCalled();
    });
  });
});
