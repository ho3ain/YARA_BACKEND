import { Test, TestingModule } from '@nestjs/testing';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

import { RefillRequestService } from './refillRequest.service';
import { PatientMedicationService } from './patientMedication.service';
import { ReminderCoreService } from '../../reminder-core/services/reminderCore.service';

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

  // Repair (OPS-060 gate): the constructor moved to class tokens —
  // ReminderCoreService (with cancelReminderByEntity), not the legacy
  // 'ReminderService' string this harness used to fake.
  const reminderService = {
    cancelReminderByEntity: jest.fn().mockResolvedValue(undefined),
  };

  // Repair (OPS-060 gate): the service gained a PatientMedicationService
  // dependency (ownership-scoped medication lookup); the harness never
  // provided it, so the whole suite failed at DI — not a behavior change.
  const patientMedicationService = {
    getPatientMedicationOrFail: jest.fn(),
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
          provide: ReminderCoreService,
          useValue: reminderService,
        },
        {
          provide: PatientMedicationService,
          useValue: patientMedicationService,
        },
      ],
    }).compile();

    service = module.get<RefillRequestService>(RefillRequestService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('createRefillRequest', () => {
    it('should throw NotFoundException when patient medication does not exist', async () => {
      // Repair: ownership/existence lookup moved into PatientMedicationService
      patientMedicationService.getPatientMedicationOrFail.mockRejectedValue(
        new NotFoundException('Patient medication not found'),
      );

      await expect(
        service.createRefillRequest(patientId, {
          patient_medication_id: patientMedicationId,
        } as any),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('should throw ConflictException when refill is already in progress', async () => {
      patientMedicationService.getPatientMedicationOrFail.mockResolvedValue({
        patient_medication_id: patientMedicationId,
        patient_id: patientId,
        is_active: true,
      });

      refillRequestRepo.exist.mockResolvedValue(true);

      await expect(
        service.createRefillRequest(patientId, {
          patient_medication_id: patientMedicationId,
        } as any),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('should create refill request inside transaction', async () => {
      patientMedicationService.getPatientMedicationOrFail.mockResolvedValue({
        patient_medication_id: patientMedicationId,
        patient_id: patientId,
        is_active: true,
      });

      const transactionalManager = {
        create: jest.fn().mockImplementation((entity, payload) => payload),
        save: jest.fn().mockImplementation(async (_entity, value) => ({
          inventory_id: 'inventory-id',
          id: refillRequestId,
          ...(value ?? {}),
        })),
        findOne: jest.fn().mockResolvedValue({
          inventory_id: 'inventory-id',
          patient_medication_id: patientMedicationId,
          refill_in_progress: false,
        }),
      };

      dataSource.transaction.mockImplementation(async (callback) => {
        return callback(transactionalManager);
      });

      const result = await service.createRefillRequest(patientId, {
        patient_medication_id: patientMedicationId,
        note: 'Need refill',
      });

      expect(dataSource.transaction).toHaveBeenCalled();
      expect(transactionalManager.create).toHaveBeenCalled();
      expect(transactionalManager.save).toHaveBeenCalled();
      expect(transactionalManager.findOne).toHaveBeenCalledWith(
        MedicationInventory,
        { where: { patient_medication_id: patientMedicationId } },
      );
      expect(result).toMatchObject({ id: refillRequestId, status: 'PENDING' });
    });

    it('should cancel refill reminder after successful request when reminder service exists', async () => {
      patientMedicationService.getPatientMedicationOrFail.mockResolvedValue({
        patient_medication_id: patientMedicationId,
        patient_id: patientId,
        is_active: true,
      });

      const transactionalManager = {
        create: jest.fn().mockImplementation((entity, payload) => payload),
        save: jest.fn().mockImplementation(async (_entity, value) => ({
          inventory_id: 'inventory-id',
          id: refillRequestId,
          ...(value ?? {}),
        })),
        findOne: jest.fn().mockResolvedValue({
          inventory_id: 'inventory-id',
          patient_medication_id: patientMedicationId,
          refill_in_progress: false,
        }),
      };

      dataSource.transaction.mockImplementation(async (callback) => {
        return callback(transactionalManager);
      });

      await service.createRefillRequest(patientId, {
        patient_medication_id: patientMedicationId,
      });

      // service calls cancelReminderByEntity(entityType, entityId)
      expect(reminderService.cancelReminderByEntity).toHaveBeenCalledWith(
        'medication_refill',
        'inventory-id',
      );
    });

    it('should propagate transaction errors', async () => {
      patientMedicationService.getPatientMedicationOrFail.mockResolvedValue({
        patient_medication_id: patientMedicationId,
        patient_id: patientId,
        is_active: true,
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
