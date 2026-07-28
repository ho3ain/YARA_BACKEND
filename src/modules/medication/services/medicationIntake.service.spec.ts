import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { getRepositoryToken } from '@nestjs/typeorm';

import { MedicationIntakeService } from './medicationIntake.service';

import { MedicationIntakeLog } from '../../../entities/medication/medication-intake-log.entity';
import { PatientMedication } from '../../../entities/medication/patient-medication.entity';
import { MedicationInventory } from '../../../entities/medication/medication-inventory.entity';

import {
  createMockRepository,
  MockRepository,
} from '../test-utils/mock-repository';

describe('MedicationIntakeService', () => {
  let service: MedicationIntakeService;

  let intakeLogRepo: MockRepository<MedicationIntakeLog>;
  let patientMedicationRepo: MockRepository<PatientMedication>;
  let inventoryRepo: MockRepository<MedicationInventory>;

  const patientId = '11111111-1111-1111-1111-111111111111';
  const patientMedicationId = '22222222-2222-2222-2222-222222222222';

  const streakService = {
    recordTakenDose: jest.fn(),
    recordMissedDose: jest.fn(),
  };

  beforeEach(async () => {
    intakeLogRepo = createMockRepository();
    patientMedicationRepo = createMockRepository();
    inventoryRepo = createMockRepository();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        MedicationIntakeService,
        {
          provide: getRepositoryToken(MedicationIntakeLog),
          useValue: intakeLogRepo,
        },
        {
          provide: getRepositoryToken(PatientMedication),
          useValue: patientMedicationRepo,
        },
        {
          provide: getRepositoryToken(MedicationInventory),
          useValue: inventoryRepo,
        },
        {
          provide: 'MedicationStreakService',
          useValue: streakService,
        },
      ],
    })
      .overrideProvider('MedicationStreakService')
      .useValue(streakService)
      .compile();

    service = module.get<MedicationIntakeService>(MedicationIntakeService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('recordIntake', () => {
    it('should throw BadRequestException when patient medication id is missing', async () => {
      await expect(
        service.recordIntake(patientId, {
          status: 'taken',
        } as any),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('should throw NotFoundException when patient medication does not exist', async () => {
      patientMedicationRepo.findOne.mockResolvedValue(null);

      await expect(
        service.recordIntake(patientId, {
          patient_medication_id: patientMedicationId,
          status: 'taken',
        } as any),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('should record taken intake successfully', async () => {
      patientMedicationRepo.findOne.mockResolvedValue({
        id: patientMedicationId,
        patient_id: patientId,
      });

      intakeLogRepo.create.mockReturnValue({
        patient_medication_id: patientMedicationId,
        status: 'taken',
      });

      intakeLogRepo.save.mockResolvedValue({
        id: 'log-id',
        patient_medication_id: patientMedicationId,
        status: 'taken',
        taken_at: new Date(),
      });

      inventoryRepo.findOne.mockResolvedValue({
        id: 'inventory-id',
        patient_medication_id: patientMedicationId,
        quantity: 10,
      });

      inventoryRepo.save.mockImplementation(async (entity) => entity);

      streakService.recordTakenDose.mockResolvedValue({
        current_streak: 2,
      });

      const result = await service.recordIntake(patientId, {
        patient_medication_id: patientMedicationId,
        status: 'taken',
        expected_at: new Date().toISOString(),
      } as any);

      expect(intakeLogRepo.create).toHaveBeenCalled();
      expect(intakeLogRepo.save).toHaveBeenCalled();
      expect(streakService.recordTakenDose).toHaveBeenCalled();
      expect(result).toBeDefined();
    });

    it('should decrease inventory when dose is taken and inventory exists', async () => {
      patientMedicationRepo.findOne.mockResolvedValue({
        id: patientMedicationId,
        patient_id: patientId,
      });

      intakeLogRepo.create.mockImplementation((payload) => payload);
      intakeLogRepo.save.mockImplementation(async (payload) => ({
        id: 'log-id',
        ...payload,
      }));

      const inventory = {
        id: 'inventory-id',
        patient_medication_id: patientMedicationId,
        quantity: 5,
      };

      inventoryRepo.findOne.mockResolvedValue(inventory);
      inventoryRepo.save.mockImplementation(async (entity) => entity);

      await service.recordIntake(patientId, {
        patient_medication_id: patientMedicationId,
        status: 'taken',
      } as any);

      expect(inventoryRepo.save).toHaveBeenCalled();
      expect(inventory.quantity).toBe(4);
    });

    it('should not decrease inventory below zero', async () => {
      patientMedicationRepo.findOne.mockResolvedValue({
        id: patientMedicationId,
        patient_id: patientId,
      });

      intakeLogRepo.create.mockImplementation((payload) => payload);
      intakeLogRepo.save.mockImplementation(async (payload) => ({
        id: 'log-id',
        ...payload,
      }));

      const inventory = {
        id: 'inventory-id',
        patient_medication_id: patientMedicationId,
        quantity: 0,
      };

      inventoryRepo.findOne.mockResolvedValue(inventory);
      inventoryRepo.save.mockImplementation(async (entity) => entity);

      await service.recordIntake(patientId, {
        patient_medication_id: patientMedicationId,
        status: 'taken',
      } as any);

      expect(inventory.quantity).toBe(0);
    });

    it('should record missed dose and reset streak', async () => {
      patientMedicationRepo.findOne.mockResolvedValue({
        id: patientMedicationId,
        patient_id: patientId,
      });

      intakeLogRepo.create.mockImplementation((payload) => payload);
      intakeLogRepo.save.mockImplementation(async (payload) => ({
        id: 'log-id',
        ...payload,
      }));

      streakService.recordMissedDose.mockResolvedValue({
        current_streak: 0,
      });

      const result = await service.recordIntake(patientId, {
        patient_medication_id: patientMedicationId,
        status: 'missed',
      } as any);

      expect(streakService.recordMissedDose).toHaveBeenCalledWith(
        patientMedicationId,
      );
      expect(result.status).toBe('missed');
    });

    it('should record skipped dose without decreasing inventory', async () => {
      patientMedicationRepo.findOne.mockResolvedValue({
        id: patientMedicationId,
        patient_id: patientId,
      });

      intakeLogRepo.create.mockImplementation((payload) => payload);
      intakeLogRepo.save.mockImplementation(async (payload) => ({
        id: 'log-id',
        ...payload,
      }));

      const result = await service.recordIntake(patientId, {
        patient_medication_id: patientMedicationId,
        status: 'skipped',
      } as any);

      expect(inventoryRepo.save).not.toHaveBeenCalled();
      expect(result.status).toBe('skipped');
    });
  });

  describe('listIntakeLogs', () => {
    it('should list intake logs for patient medication', async () => {
      patientMedicationRepo.findOne.mockResolvedValue({
        id: patientMedicationId,
        patient_id: patientId,
      });

      intakeLogRepo.findAndCount.mockResolvedValue([
        [
          {
            id: 'log-id',
            patient_medication_id: patientMedicationId,
            status: 'taken',
          },
        ],
        1,
      ]);

      const result = await service.listIntakeLogs(
        patientId,
        patientMedicationId,
        {
          page: 1,
          limit: 10,
        } as any,
      );

      expect(intakeLogRepo.findAndCount).toHaveBeenCalled();
      expect(result).toBeDefined();
    });

    it('should throw NotFoundException if patient medication does not exist', async () => {
      patientMedicationRepo.findOne.mockResolvedValue(null);

      await expect(
        service.listIntakeLogs(patientId, patientMedicationId, {
          page: 1,
          limit: 10,
        } as any),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });
});
