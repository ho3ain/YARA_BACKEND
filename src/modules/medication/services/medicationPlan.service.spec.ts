import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { getRepositoryToken } from '@nestjs/typeorm';

import { MedicationPlanService } from './medicationPlan.service';

import { MedicationPlan } from '../../../entities/medication/medication-plan.entity';
import { PatientMedication } from '../../../entities/medication/patient-medication.entity';

import {
  createMockRepository,
  MockRepository,
} from '../test-utils/mock-repository';

describe('MedicationPlanService', () => {
  let service: MedicationPlanService;

  let planRepo: MockRepository<MedicationPlan>;
  let patientMedicationRepo: MockRepository<PatientMedication>;

  const patientId = '11111111-1111-1111-1111-111111111111';
  const patientMedicationId = '22222222-2222-2222-2222-222222222222';
  const planId = '33333333-3333-3333-3333-333333333333';

  beforeEach(async () => {
    planRepo = createMockRepository();
    patientMedicationRepo = createMockRepository();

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
      ],
    }).compile();

    service = module.get<MedicationPlanService>(MedicationPlanService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('listMedicationPlans', () => {
    it('should list medication plans for patient', async () => {
      planRepo.find.mockResolvedValue([
        {
          id: planId,
          patient_medication_id: patientMedicationId,
        },
      ]);

      const result = await service.listMedicationPlans(patientId);

      expect(planRepo.find).toHaveBeenCalled();
      expect(result).toHaveLength(1);
    });
  });

  describe('createMedicationPlan', () => {
    it('should throw BadRequestException when patient medication id is missing', async () => {
      await expect(
        service.createMedicationPlan(patientId, {} as any),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('should throw NotFoundException when patient medication does not exist', async () => {
      patientMedicationRepo.findOne.mockResolvedValue(null);

      await expect(
        service.createMedicationPlan(patientId, {
          patient_medication_id: patientMedicationId,
          times: ['08:00'],
        } as any),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('should create medication plan successfully', async () => {
      patientMedicationRepo.findOne.mockResolvedValue({
        id: patientMedicationId,
        patient_id: patientId,
      });

      const created = {
        patient_medication_id: patientMedicationId,
        times: ['08:00', '20:00'],
        frequency: 'daily',
      };

      planRepo.create.mockReturnValue(created);
      planRepo.save.mockResolvedValue({
        id: planId,
        ...created,
      });

      const result = await service.createMedicationPlan(patientId, {
        patient_medication_id: patientMedicationId,
        times: ['08:00', '20:00'],
        frequency: 'daily',
      } as any);

      expect(planRepo.create).toHaveBeenCalled();
      expect(planRepo.save).toHaveBeenCalledWith(created);
      expect(result.id).toBe(planId);
    });
  });

  describe('updateMedicationPlan', () => {
    it('should update plan successfully', async () => {
      planRepo.findOne.mockResolvedValue({
        id: planId,
        patient_medication: {
          patient_id: patientId,
        },
        times: ['08:00'],
      });

      planRepo.save.mockImplementation(async (entity) => entity);

      const result = await service.updateMedicationPlan(patientId, planId, {
        times: ['09:00'],
      } as any);

      expect(planRepo.save).toHaveBeenCalled();
      expect(result.times).toEqual(['09:00']);
    });

    it('should throw NotFoundException when plan does not exist', async () => {
      planRepo.findOne.mockResolvedValue(null);

      await expect(
        service.updateMedicationPlan(patientId, planId, {
          times: ['09:00'],
        } as any),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('deleteMedicationPlan', () => {
    it('should delete plan successfully', async () => {
      planRepo.findOne.mockResolvedValue({
        id: planId,
        patient_medication: {
          patient_id: patientId,
        },
      });

      planRepo.delete.mockResolvedValue({ affected: 1 });

      const result = await service.deleteMedicationPlan(patientId, planId);

      expect(planRepo.delete).toHaveBeenCalledWith(planId);
      expect(result).toBeDefined();
    });

    it('should throw NotFoundException when plan does not exist', async () => {
      planRepo.findOne.mockResolvedValue(null);

      await expect(
        service.deleteMedicationPlan(patientId, planId),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });
});
