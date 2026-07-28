import { Test, TestingModule } from '@nestjs/testing';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { getRepositoryToken } from '@nestjs/typeorm';

import { MedicationCatalogService } from './medicationCatalog.service';

import { Medication } from '../../../entities/medication/medication.entity';

import {
  createMockRepository,
  MockRepository,
} from '../test-utils/mock-repository';

describe('MedicationCatalogService', () => {
  let service: MedicationCatalogService;
  let medicationRepo: MockRepository<Medication>;

  const medicationId = '11111111-1111-1111-1111-111111111111';

  beforeEach(async () => {
    medicationRepo = createMockRepository();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        MedicationCatalogService,
        {
          provide: getRepositoryToken(Medication),
          useValue: medicationRepo,
        },
      ],
    }).compile();

    service = module.get<MedicationCatalogService>(MedicationCatalogService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('listMedications', () => {
    it('should list medications', async () => {
      medicationRepo.findAndCount.mockResolvedValue([
        [
          {
            id: medicationId,
            name: 'Metformin',
          },
        ],
        1,
      ]);

      const result = await service.listMedications({
        page: 1,
        limit: 10,
      } as any);

      expect(medicationRepo.findAndCount).toHaveBeenCalled();
      expect(result).toBeDefined();
    });

    it('should list medications with search query', async () => {
      medicationRepo.findAndCount.mockResolvedValue([
        [
          {
            id: medicationId,
            name: 'Metformin',
          },
        ],
        1,
      ]);

      const result = await service.listMedications({
        page: 1,
        limit: 10,
        search: 'met',
      } as any);

      expect(medicationRepo.findAndCount).toHaveBeenCalled();
      expect(result).toBeDefined();
    });
  });

  describe('getMedicationById', () => {
    it('should return medication by id', async () => {
      medicationRepo.findOne.mockResolvedValue({
        id: medicationId,
        name: 'Metformin',
      });

      const result = await service.getMedicationById(medicationId);

      expect(result.id).toBe(medicationId);
    });

    it('should throw NotFoundException when medication does not exist', async () => {
      medicationRepo.findOne.mockResolvedValue(null);

      await expect(
        service.getMedicationById(medicationId),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('createMedication', () => {
    it('should throw ConflictException when medication with same name exists', async () => {
      medicationRepo.findOne.mockResolvedValue({
        id: medicationId,
        name: 'Metformin',
      });

      await expect(
        service.createMedication({
          name: 'Metformin',
        } as any),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('should create medication successfully', async () => {
      medicationRepo.findOne.mockResolvedValue(null);

      medicationRepo.create.mockReturnValue({
        name: 'Metformin',
        generic_name: 'Metformin',
      });

      medicationRepo.save.mockResolvedValue({
        id: medicationId,
        name: 'Metformin',
        generic_name: 'Metformin',
      });

      const result = await service.createMedication({
        name: 'Metformin',
        generic_name: 'Metformin',
      } as any);

      expect(medicationRepo.create).toHaveBeenCalled();
      expect(medicationRepo.save).toHaveBeenCalled();
      expect(result.id).toBe(medicationId);
    });
  });

  describe('updateMedication', () => {
    it('should update medication successfully', async () => {
      medicationRepo.findOne.mockResolvedValue({
        id: medicationId,
        name: 'Old Name',
      });

      medicationRepo.save.mockImplementation(async (entity) => entity);

      const result = await service.updateMedication(medicationId, {
        name: 'New Name',
      });

      expect(result.name).toBe('New Name');
      expect(medicationRepo.save).toHaveBeenCalled();
    });

    it('should throw NotFoundException when medication does not exist', async () => {
      medicationRepo.findOne.mockResolvedValue(null);

      await expect(
        service.updateMedication(medicationId, {
          name: 'New Name',
        } as any),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('deleteMedication', () => {
    it('should delete medication successfully', async () => {
      medicationRepo.findOne.mockResolvedValue({
        id: medicationId,
        name: 'Metformin',
      });

      medicationRepo.delete.mockResolvedValue({ affected: 1 });

      const result = await service.deleteMedication(medicationId);

      expect(medicationRepo.delete).toHaveBeenCalledWith(medicationId);
      expect(result).toBeDefined();
    });

    it('should throw NotFoundException when medication does not exist', async () => {
      medicationRepo.findOne.mockResolvedValue(null);

      await expect(
        service.deleteMedication(medicationId),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });
});
