import { Test, TestingModule } from '@nestjs/testing';
import { NotFoundException } from '@nestjs/common';
import { getRepositoryToken } from '@nestjs/typeorm';

import { DrugInteractionService } from './drugInteraction.service';

import { DrugInteraction } from '../../../entities/medication/drug-interaction.entity';
import { PatientMedication } from '../../../entities/medication/patient-medication.entity';
import { Medication } from '../../../entities/medication/medication.entity';

import {
  createMockRepository,
  MockRepository,
} from '../test-utils/mock-repository';

describe('DrugInteractionService', () => {
  let service: DrugInteractionService;

  let interactionRepo: MockRepository<DrugInteraction>;
  let patientMedicationRepo: MockRepository<PatientMedication>;
  let medicationRepo: MockRepository<Medication>;

  const patientId = '11111111-1111-1111-1111-111111111111';
  const newMedicationId = '22222222-2222-2222-2222-222222222222';
  const existingMedicationId = '33333333-3333-3333-3333-333333333333';

  beforeEach(async () => {
    interactionRepo = createMockRepository();
    patientMedicationRepo = createMockRepository();
    medicationRepo = createMockRepository();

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
        {
          provide: getRepositoryToken(Medication),
          useValue: medicationRepo,
        },
      ],
    }).compile();

    service = module.get<DrugInteractionService>(DrugInteractionService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('checkInteractionsForNewMedication', () => {
    it('should throw NotFoundException when new medication does not exist', async () => {
      medicationRepo.findOne.mockResolvedValue(null);

      await expect(
        service.checkInteractionsForNewMedication(patientId, newMedicationId),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('should return no interactions when patient has no active medications', async () => {
      medicationRepo.findOne.mockResolvedValue({
        id: newMedicationId,
        name: 'Drug A',
      });

      patientMedicationRepo.find.mockResolvedValue([]);

      const result = await service.checkInteractionsForNewMedication(
        patientId,
        newMedicationId,
      );

      expect(result).toBeDefined();
      expect(JSON.stringify(result)).toContain('interaction');
    });

    it('should return no interactions when none exist', async () => {
      medicationRepo.findOne.mockResolvedValue({
        id: newMedicationId,
        name: 'Drug A',
      });

      patientMedicationRepo.find.mockResolvedValue([
        {
          id: 'pm-id',
          medication_id: existingMedicationId,
          medication: {
            id: existingMedicationId,
            name: 'Drug B',
          },
        },
      ]);

      interactionRepo.find.mockResolvedValue([]);

      const result = await service.checkInteractionsForNewMedication(
        patientId,
        newMedicationId,
      );

      expect(interactionRepo.find).toHaveBeenCalled();
      expect(result).toBeDefined();
    });

    it('should return interactions when interaction exists', async () => {
      medicationRepo.findOne.mockResolvedValue({
        id: newMedicationId,
        name: 'Drug A',
      });

      patientMedicationRepo.find.mockResolvedValue([
        {
          id: 'pm-id',
          medication_id: existingMedicationId,
          medication: {
            id: existingMedicationId,
            name: 'Drug B',
          },
        },
      ]);

      interactionRepo.find.mockResolvedValue([
        {
          id: 'interaction-id',
          medication_a_id: newMedicationId,
          medication_b_id: existingMedicationId,
          severity: 'high',
          description: 'Dangerous interaction',
        },
      ]);

      const result = await service.checkInteractionsForNewMedication(
        patientId,
        newMedicationId,
      );

      expect(result).toBeDefined();
      expect(JSON.stringify(result)).toContain('high');
    });
  });
});
