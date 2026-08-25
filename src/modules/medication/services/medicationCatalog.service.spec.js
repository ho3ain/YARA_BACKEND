"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const testing_1 = require("@nestjs/testing");
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const medicationCatalog_service_1 = require("./medicationCatalog.service");
const medication_entity_1 = require("../../../entities/medication/medication.entity");
const mock_repository_1 = require("../test-utils/mock-repository");
describe('MedicationCatalogService', () => {
    let service;
    let medicationRepo;
    const medicationId = '11111111-1111-1111-1111-111111111111';
    beforeEach(async () => {
        medicationRepo = (0, mock_repository_1.createMockRepository)();
        const module = await testing_1.Test.createTestingModule({
            providers: [
                medicationCatalog_service_1.MedicationCatalogService,
                {
                    provide: (0, typeorm_1.getRepositoryToken)(medication_entity_1.Medication),
                    useValue: medicationRepo,
                },
            ],
        }).compile();
        service = module.get(medicationCatalog_service_1.MedicationCatalogService);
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
            });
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
            });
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
            await expect(service.getMedicationById(medicationId)).rejects.toBeInstanceOf(common_1.NotFoundException);
        });
    });
    describe('createMedication', () => {
        it('should throw ConflictException when medication with same name exists', async () => {
            medicationRepo.findOne.mockResolvedValue({
                id: medicationId,
                name: 'Metformin',
            });
            await expect(service.createMedication({
                name: 'Metformin',
            })).rejects.toBeInstanceOf(common_1.ConflictException);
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
            });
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
            await expect(service.updateMedication(medicationId, {
                name: 'New Name',
            })).rejects.toBeInstanceOf(common_1.NotFoundException);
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
            await expect(service.deleteMedication(medicationId)).rejects.toBeInstanceOf(common_1.NotFoundException);
        });
    });
});
