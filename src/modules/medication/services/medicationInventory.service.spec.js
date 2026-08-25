"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const testing_1 = require("@nestjs/testing");
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const medicationInventory_service_1 = require("./medicationInventory.service");
const medication_inventory_entity_1 = require("../../../entities/medication/medication-inventory.entity");
const patient_medication_entity_1 = require("../../../entities/medication/patient-medication.entity");
const mock_repository_1 = require("../test-utils/mock-repository");
describe('MedicationInventoryService', () => {
    let service;
    let inventoryRepo;
    let patientMedicationRepo;
    const patientId = '11111111-1111-1111-1111-111111111111';
    const patientMedicationId = '22222222-2222-2222-2222-222222222222';
    const inventoryId = '33333333-3333-3333-3333-333333333333';
    beforeEach(async () => {
        inventoryRepo = (0, mock_repository_1.createMockRepository)();
        patientMedicationRepo = (0, mock_repository_1.createMockRepository)();
        const module = await testing_1.Test.createTestingModule({
            providers: [
                medicationInventory_service_1.MedicationInventoryService,
                {
                    provide: (0, typeorm_1.getRepositoryToken)(medication_inventory_entity_1.MedicationInventory),
                    useValue: inventoryRepo,
                },
                {
                    provide: (0, typeorm_1.getRepositoryToken)(patient_medication_entity_1.PatientMedication),
                    useValue: patientMedicationRepo,
                },
            ],
        }).compile();
        service = module.get(medicationInventory_service_1.MedicationInventoryService);
    });
    afterEach(() => {
        jest.clearAllMocks();
    });
    describe('upsertInventory', () => {
        it('should throw BadRequestException when patientMedicationId is missing', async () => {
            await expect(service.upsertInventory(patientId, {
                quantity: 10,
            })).rejects.toBeInstanceOf(common_1.BadRequestException);
        });
        it('should throw BadRequestException when quantity is negative', async () => {
            await expect(service.upsertInventory(patientId, {
                patient_medication_id: patientMedicationId,
                quantity: -1,
            })).rejects.toBeInstanceOf(common_1.BadRequestException);
        });
        it('should throw BadRequestException when quantity is not a number', async () => {
            await expect(service.upsertInventory(patientId, {
                patient_medication_id: patientMedicationId,
                quantity: 'invalid',
            })).rejects.toBeInstanceOf(common_1.BadRequestException);
        });
        it('should throw NotFoundException when patient medication does not exist', async () => {
            patientMedicationRepo.findOne.mockResolvedValue(null);
            await expect(service.upsertInventory(patientId, {
                patient_medication_id: patientMedicationId,
                quantity: 10,
            })).rejects.toBeInstanceOf(common_1.NotFoundException);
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
            });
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
            });
            expect(inventoryRepo.save).toHaveBeenCalled();
            expect(result.quantity).toBe(20);
        });
    });
    describe('getInventory', () => {
        it('should return inventory for patient medication', async () => {
            const qb = (0, mock_repository_1.createMockQueryBuilder)();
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
            const qb = (0, mock_repository_1.createMockQueryBuilder)();
            qb.getOne.mockResolvedValue(null);
            inventoryRepo.createQueryBuilder.mockReturnValue(qb);
            await expect(service.getInventory(patientId, patientMedicationId)).rejects.toBeInstanceOf(common_1.NotFoundException);
        });
    });
});
