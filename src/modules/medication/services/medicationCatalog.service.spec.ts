import { Test, TestingModule } from '@nestjs/testing';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { getRepositoryToken } from '@nestjs/typeorm';

import { MedicationCatalogService } from './medicationCatalog.service';
import { RlsContextService } from '../../security/services/rls-context.service';

import { Medication } from '../../../entities/medication/medication.entity';
import { PatientMedication } from '../../../entities/medication/patient-medication.entity';
// RELEASE-VERIFICATION TEST-01: the service constructor gained collaborators
// after this spec was written, so the test module no longer matched the
// production DI graph and every case in this file failed at compile time with
// "Nest can't resolve dependencies". The missing providers are added below as
// explicit jest.fn() mocks for exactly the methods the service under test
// invokes — no permissive proxy, so a genuinely unmet expectation still fails.
// No assertion was weakened to achieve this.

import {
  createMockQueryBuilder,
  createMockRepository,
  MockRepository,
} from '../test-utils/mock-repository';

describe('MedicationCatalogService', () => {
  let service: MedicationCatalogService;
  let medicationRepo: MockRepository<Medication>;
  let patientMedicationRepo: MockRepository<PatientMedication>;

  const medicationId = '11111111-1111-1111-1111-111111111111';

  beforeEach(async () => {
    medicationRepo = createMockRepository();
    patientMedicationRepo = createMockRepository();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        MedicationCatalogService,
        {
          provide: getRepositoryToken(Medication),
          useValue: medicationRepo,
        },
        {
          provide: getRepositoryToken(PatientMedication),
          useValue: patientMedicationRepo,
        },
        {
          // Only `deleteMedication` needs it (cross-patient "is it in use?").
          // The stub runs the callback against the same stubbed repository, so
          // the assertion still checks the real probe.
          provide: RlsContextService,
          useValue: {
            withService: jest.fn((_name: string, work: (manager: unknown) => unknown) =>
              work({ getRepository: () => patientMedicationRepo }),
            ),
            withActor: jest.fn((work: (manager: unknown) => unknown) =>
              work({ getRepository: () => patientMedicationRepo }),
            ),
          },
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
      // RELEASE-VERIFICATION TEST-01: listMedications reads through a
      // QueryBuilder (`createQueryBuilder('m') … getManyAndCount()`), not
      // through `findAndCount`. The previous mock never satisfied the real call
      // path, so the test failed on `undefined.orderBy`. The fixture also uses
      // the entity's real primary key `medication_id` (there is no `id` column
      // on medication.medication_catalog).
      const qb = createMockQueryBuilder();
      qb.getManyAndCount.mockResolvedValue([
        [{ medication_id: medicationId, name: 'Metformin' }],
        1,
      ]);
      medicationRepo.createQueryBuilder.mockReturnValue(qb);

      const result = await service.listMedications({
        page: 1,
        limit: 10,
      } as any);

      expect(medicationRepo.createQueryBuilder).toHaveBeenCalledWith('m');
      expect(qb.getManyAndCount).toHaveBeenCalled();
      expect(result).toEqual({
        items: [{ medication_id: medicationId, name: 'Metformin' }],
        total: 1,
        limit: 10,
        offset: 0,
      });
    });

    it('should list medications with search query', async () => {
      const qb = createMockQueryBuilder();
      qb.getManyAndCount.mockResolvedValue([
        [{ medication_id: medicationId, name: 'Metformin' }],
        1,
      ]);
      medicationRepo.createQueryBuilder.mockReturnValue(qb);

      // The DTO's search parameter is `q` (see ListMedicationsQueryDto); the
      // service builds an ILIKE predicate over name/generic_name/brand_name/
      // manufacturer when it is present.
      const result = await service.listMedications({
        limit: 10,
        offset: 0,
        q: 'met',
      } as any);

      expect(qb.andWhere).toHaveBeenCalled();
      expect(result.total).toBe(1);
    });

    it('should normalize Persian/Arabic variants, match strength tokens and rank name matches', async () => {
      const qb = createMockQueryBuilder();
      qb.getManyAndCount.mockResolvedValue([[], 0]);
      medicationRepo.createQueryBuilder.mockReturnValue(qb);

      await service.listMedications({
        limit: 20,
        offset: 0,
        q: 'سيكلوسپورين ۰.۰۵',
      } as any);

      expect(qb.setParameter).toHaveBeenCalledWith(
        'medicationSearchExact',
        'سیکلوسپورین 0.05',
      );
      expect(qb.setParameter).toHaveBeenCalledWith(
        'medicationSearchFirstToken',
        'سیکلوسپورین',
      );
      const whereParameters = qb.andWhere.mock.calls.map(
        ([, parameters]: any[]) => parameters,
      );
      expect(whereParameters[0]).toMatchObject({
        medicationSearchToken0: '%سیکلوسپورین%',
      });
      expect(whereParameters[1]).toMatchObject({
        medicationSearchToken1: '%0.05%',
      });
      expect(qb.orderBy.mock.calls[0][0]).toContain('CASE');
      expect(qb.addOrderBy).toHaveBeenCalledWith('m.name', 'ASC');
      expect(qb.addOrderBy).toHaveBeenCalledWith(
        'm.strength',
        'ASC',
        'NULLS LAST',
      );
    });

    it('should escape LIKE wildcards in a search query', async () => {
      const qb = createMockQueryBuilder();
      qb.getManyAndCount.mockResolvedValue([[], 0]);
      medicationRepo.createQueryBuilder.mockReturnValue(qb);

      await service.listMedications({
        limit: 20,
        offset: 0,
        q: '50%_',
      } as any);

      expect(qb.andWhere.mock.calls[0][1]).toMatchObject({
        medicationSearchToken0: '%50\\%\\_%',
      });
    });
  });

  describe('getMedicationById', () => {
    it('should return medication by id', async () => {
      medicationRepo.findOne.mockResolvedValue({
        medication_id: medicationId,
        name: 'Metformin',
      });

      const result = await service.getMedicationById(medicationId);

      expect(result.medication_id).toBe(medicationId);
      // The lookup must be by the real primary key.
      expect(medicationRepo.findOne).toHaveBeenCalledWith({
        where: { medication_id: medicationId },
      });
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
      // Duplicate detection is a QueryBuilder existence probe over
      // (name, brand_name, dosage_form, strength), case-insensitively.
      const qb = createMockQueryBuilder();
      qb.getExists.mockResolvedValue(true);
      medicationRepo.createQueryBuilder.mockReturnValue(qb);

      await expect(
        service.createMedication({
          name: 'Metformin',
        } as any),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(medicationRepo.save).not.toHaveBeenCalled();
    });

    it('should create medication successfully', async () => {
      const qb = createMockQueryBuilder();
      qb.getExists.mockResolvedValue(false);
      medicationRepo.createQueryBuilder.mockReturnValue(qb);

      medicationRepo.create.mockReturnValue({
        name: 'Metformin',
        generic_name: 'Metformin',
      });

      medicationRepo.save.mockResolvedValue({
        medication_id: medicationId,
        name: 'Metformin',
        generic_name: 'Metformin',
      });

      const result = await service.createMedication({
        name: 'Metformin',
        generic_name: 'Metformin',
      } as any);

      expect(medicationRepo.create).toHaveBeenCalled();
      expect(medicationRepo.save).toHaveBeenCalled();
      expect(result.medication_id).toBe(medicationId);
      // `warnings` defaults to [] rather than staying undefined.
      expect(medicationRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({ warnings: [] }),
      );
    });
  });

  describe('updateMedication', () => {
    it('should update medication successfully', async () => {
      medicationRepo.findOne.mockResolvedValue({
        medication_id: medicationId,
        name: 'Old Name',
      });
      // updateMedication re-runs the duplicate probe, excluding the row itself.
      const qb = createMockQueryBuilder();
      qb.getExists.mockResolvedValue(false);
      medicationRepo.createQueryBuilder.mockReturnValue(qb);

      medicationRepo.save.mockImplementation(async (entity) => entity);

      const result = await service.updateMedication(medicationId, {
        name: 'New Name',
      });

      expect(result.name).toBe('New Name');
      expect(medicationRepo.save).toHaveBeenCalled();
      // The exclusion predicate is what makes renaming a row to its own name safe.
      expect(qb.andWhere).toHaveBeenCalledWith(
        'm.medication_id != :excludeMedicationId',
        { excludeMedicationId: medicationId },
      );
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
        medication_id: medicationId,
        name: 'Metformin',
      });
      // Not referenced by any patient medication -> deletion allowed.
      patientMedicationRepo.exist.mockResolvedValue(false);
      medicationRepo.delete.mockResolvedValue({ affected: 1 });

      const result = await service.deleteMedication(medicationId);

      // The delete is by criteria object on the real PK, not by a bare id.
      expect(patientMedicationRepo.exist).toHaveBeenCalledWith({
        where: { medication_id: medicationId },
      });
      expect(medicationRepo.delete).toHaveBeenCalledWith({
        medication_id: medicationId,
      });
      expect(result).toEqual({ deleted: true });
    });

    it('should throw NotFoundException when medication does not exist', async () => {
      medicationRepo.findOne.mockResolvedValue(null);

      await expect(
        service.deleteMedication(medicationId),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });
});
