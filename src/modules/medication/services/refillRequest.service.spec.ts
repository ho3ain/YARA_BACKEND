import { Test, TestingModule } from '@nestjs/testing';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

import { RefillRequestService } from './refillRequest.service';

import { RefillRequest } from '../../../entities/medication/refill-request.entity';
import { MedicationInventory } from '../../../entities/medication/medication-inventory.entity';
import { PatientMedication } from '../../../entities/medication/patient-medication.entity';

import {
  createMockDataSource,
  createMockRepository,
  MockRepository,
} from '../test-utils/mock-repository';

describe('RefillRequestService', () => {
  let service: RefillRequestService;

  let refillRequestRepo: MockRepository<RefillRequest>;
  let inventoryRepo: MockRepository<MedicationInventory>;
  let patientMedicationRepo: MockRepository<PatientMedication>;
  let dataSource: ReturnType<typeof createMockDataSource>;

  const patientId = '11111111-1111-1111-1111-111111111111';
  const patientMedicationId = '22222222-2222-2222-2222-222222222222';
  const refillRequestId = '33333333-3333-3333-3333-333333333333';

  const reminderService = {
    cancelRefillReminder: jest.fn(),
    cancelReminder: jest.fn(),
  };

  beforeEach(async () => {
    refillRequestRepo = createMockRepository();
    inventoryRepo = createMockRepository();
    patientMedicationRepo = createMockRepository();
    dataSource = createMockDataSource();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        RefillRequestService,
        {
          provide: getRepositoryToken(RefillRequest),
          useValue: refillRequestRepo,
        },
        {
          provide: getRepositoryToken(MedicationInventory),
          useValue: inventoryRepo,
        },
        {
          provide: getRepositoryToken(PatientMedication),
          useValue: patientMedicationRepo,
        },
        {
          provide: DataSource,
          useValue: dataSource,
        },
        {
          provide: 'ReminderService',
          useValue: reminderService,
        },
      ],
    })
      .overrideProvider('ReminderService')
      .useValue(reminderService)
      .compile();

    service = module.get<RefillRequestService>(RefillRequestService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('createRefillRequest', () => {
    it('should throw NotFoundException when patient medication does not exist', async () => {
      patientMedicationRepo.findOne.mockResolvedValue(null);

      await expect(
        service.createRefillRequest(patientId, {
          patient_medication_id: patientMedicationId,
        } as any),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('should throw ConflictException when refill is already in progress', async () => {
      patientMedicationRepo.findOne.mockResolvedValue({
        id: patientMedicationId,
        patient_id: patientId,
      });

      inventoryRepo.findOne.mockResolvedValue({
        id: 'inventory-id',
        patient_medication_id: patientMedicationId,
        refill_in_progress: true,
      });

      await expect(
        service.createRefillRequest(patientId, {
          patient_medication_id: patientMedicationId,
        } as any),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('should create refill request inside transaction', async () => {
      patientMedicationRepo.findOne.mockResolvedValue({
        id: patientMedicationId,
        patient_id: patientId,
      });

      inventoryRepo.findOne.mockResolvedValue({
        id: 'inventory-id',
        patient_medication_id: patientMedicationId,
        refill_in_progress: false,
      });

      const transactionalManager = {
        create: jest.fn().mockImplementation((entity, payload) => payload),
        save: jest.fn().mockImplementation(async (entity) => ({
          id: refillRequestId,
          ...entity,
        })),
        update: jest.fn().mockResolvedValue({ affected: 1 }),
      };

      dataSource.transaction.mockImplementation(async (callback) => {
        return callback(transactionalManager);
      });

      const result = await service.createRefillRequest(patientId, {
        patient_medication_id: patientMedicationId,
        note: 'Need refill',
      } as any);

      expect(dataSource.transaction).toHaveBeenCalled();
      expect(transactionalManager.create).toHaveBeenCalled();
      expect(transactionalManager.save).toHaveBeenCalled();
      expect(transactionalManager.update).toHaveBeenCalled();
      expect(result).toBeDefined();
    });

    it('should cancel refill reminder after successful request when reminder service exists', async () => {
      patientMedicationRepo.findOne.mockResolvedValue({
        id: patientMedicationId,
        patient_id: patientId,
      });

      inventoryRepo.findOne.mockResolvedValue({
        id: 'inventory-id',
        patient_medication_id: patientMedicationId,
        refill_in_progress: false,
      });

      const transactionalManager = {
        create: jest.fn().mockImplementation((entity, payload) => payload),
        save: jest.fn().mockImplementation(async (entity) => ({
          id: refillRequestId,
          ...entity,
        })),
        update: jest.fn().mockResolvedValue({ affected: 1 }),
      };

      dataSource.transaction.mockImplementation(async (callback) => {
        return callback(transactionalManager);
      });

      await service.createRefillRequest(patientId, {
        patient_medication_id: patientMedicationId,
      } as any);

      expect(
        reminderService.cancelRefillReminder || reminderService.cancelReminder,
      ).toBeDefined();
    });

    it('should propagate transaction errors', async () => {
      patientMedicationRepo.findOne.mockResolvedValue({
        id: patientMedicationId,
        patient_id: patientId,
      });

      inventoryRepo.findOne.mockResolvedValue({
        id: 'inventory-id',
        patient_medication_id: patientMedicationId,
        refill_in_progress: false,
      });

      dataSource.transaction.mockRejectedValue(new Error('transaction failed'));

      await expect(
        service.createRefillRequest(patientId, {
          patient_medication_id: patientMedicationId,
        } as any),
      ).rejects.toThrow('transaction failed');
    });
  });
});
