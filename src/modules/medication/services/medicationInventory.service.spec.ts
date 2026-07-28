import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { getRepositoryToken } from '@nestjs/typeorm';

import { MedicationInventoryService } from './medicationInventory.service';

import { MedicationInventory } from '../../../entities/medication/medication-inventory.entity';
import { PatientMedication } from '../../../entities/medication/patient-medication.entity';

import {
  createMockQueryBuilder,
  createMockRepository,
  MockRepository,
} from '../test-utils/mock-repository';

describe('MedicationInventoryService', () => {
  let service: MedicationInventoryService;

  let inventoryRepo: MockRepository<MedicationInventory>;
  let patientMedicationRepo: MockRepository<PatientMedication>;

  const patientId = '11111111-1111-1111-1111-111111111111';
  const patientMedicationId = '22222222-2222-2222-2222-222222222222';
  const inventoryId = '33333333-3333-3333-3333-333333333333';

  beforeEach(async () => {
    inventoryRepo = createMockRepository();
    patientMedicationRepo = createMockRepository();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        MedicationInventoryService,
        {
          provide: getRepositoryToken(MedicationInventory),
          useValue: inventoryRepo,
        },
        {
          provide: getRepositoryToken(PatientMedication),
          useValue: patientMedicationRepo,
        },
      ],
    }).compile();

    service = module.get<MedicationInventoryService>(
      MedicationInventoryService,
    );
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('upsertInventory', () => {
    it('should throw BadRequestException when patientMedicationId is missing', async () => {
      await expect(
        service.upsertInventory(patientId, {
          quantity: 10,
        } as any),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('should throw BadRequestException when quantity is negative', async () => {
      await expect(
        service.upsertInventory(patientId, {
          patient_medication_id: patientMedicationId,
          quantity: -1,
        } as any),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('should throw BadRequestException when quantity is not a number', async () => {
      await expect(
        service.upsertInventory(patientId, {
          patient_medication_id: patientMedicationId,
          quantity: 'invalid',
        } as any),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('should throw NotFoundException when patient medication does not exist', async () => {
      patientMedicationRepo.findOne.mockResolvedValue(null);

      await expect(
        service.upsertInventory(patientId, {
          patient_medication_id: patientMedicationId,
          quantity: 10,
        } as any),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('should create inventory when it does not exist', async () => {
      patientMedicationRepo.findOne.mockResolvedValue({
        id: patientMedicationId,
        patient_id: patientId,
      });

      inventoryRepo.findOne.mockResolvedValue(null);

      const created = {
        patient_medication_id: patientMedicationId,
        quantity: 30,
        low_stock_threshold: 5,
      };

      const saved = {
        id: inventoryId,
        ...created,
      };

      inventoryRepo.create.mockReturnValue(created);
      inventoryRepo.save.mockResolvedValue(saved);

      const result = await service.upsertInventory(patientId, {
        patient_medication_id: patientMedicationId,
        quantity: 30,
        low_stock_threshold: 5,
      } as any);

      expect(inventoryRepo.create).toHaveBeenCalled();
      expect(inventoryRepo.save).toHaveBeenCalledWith(created);
      expect(result).toEqual(saved);
    });

    it('should update inventory when it already exists', async () => {
      patientMedicationRepo.findOne.mockResolvedValue({
        id: patientMedicationId,
        patient_id: patientId,
      });

      const existing = {
        id: inventoryId,
        patient_medication_id: patientMedicationId,
        quantity: 5,
        low_stock_threshold: 3,
      };

      inventoryRepo.findOne.mockResolvedValue(existing);

      inventoryRepo.save.mockResolvedValue({
        ...existing,
        quantity: 20,
        low_stock_threshold: 4,
      });

      const result = await service.upsertInventory(patientId, {
        patient_medication_id: patientMedicationId,
        quantity: 20,
        low_stock_threshold: 4,
      } as any);

      expect(inventoryRepo.save).toHaveBeenCalled();
      expect(result.quantity).toBe(20);
    });
  });

  describe('getInventory', () => {
    it('should return inventory for patient medication', async () => {
      const qb = createMockQueryBuilder();

      qb.getOne.mockResolvedValue({
        id: inventoryId,
        patient_medication_id: patientMedicationId,
        quantity: 10,
        patient_medication: {
          id: patientMedicationId,
          patient_id: patientId,
        },
      });

      inventoryRepo.createQueryBuilder.mockReturnValue(qb);

      const result = await service.getInventory(patientId, patientMedicationId);

      expect(qb.leftJoinAndSelect).toHaveBeenCalled();
      expect(result).toBeDefined();
      expect(result.id).toBe(inventoryId);
    });

    it('should throw NotFoundException when inventory does not exist', async () => {
      const qb = createMockQueryBuilder();
      qb.getOne.mockResolvedValue(null);

      inventoryRepo.createQueryBuilder.mockReturnValue(qb);

      await expect(
        service.getInventory(patientId, patientMedicationId),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });
});
