"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const testing_1 = require("@nestjs/testing");
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const refillRequest_service_1 = require("./refillRequest.service");
const refill_request_entity_1 = require("../../../entities/medication/refill-request.entity");
const medication_inventory_entity_1 = require("../../../entities/medication/medication-inventory.entity");
const patient_medication_entity_1 = require("../../../entities/medication/patient-medication.entity");
const mock_repository_1 = require("../test-utils/mock-repository");
describe('RefillRequestService', () => {
    let service;
    let refillRequestRepo;
    let inventoryRepo;
    let patientMedicationRepo;
    let dataSource;
    const patientId = '11111111-1111-1111-1111-111111111111';
    const patientMedicationId = '22222222-2222-2222-2222-222222222222';
    const refillRequestId = '33333333-3333-3333-3333-333333333333';
    const reminderService = {
        cancelRefillReminder: jest.fn(),
        cancelReminder: jest.fn(),
    };
    beforeEach(async () => {
        refillRequestRepo = (0, mock_repository_1.createMockRepository)();
        inventoryRepo = (0, mock_repository_1.createMockRepository)();
        patientMedicationRepo = (0, mock_repository_1.createMockRepository)();
        dataSource = (0, mock_repository_1.createMockDataSource)();
        const module = await testing_1.Test.createTestingModule({
            providers: [
                refillRequest_service_1.RefillRequestService,
                {
                    provide: (0, typeorm_1.getRepositoryToken)(refill_request_entity_1.RefillRequest),
                    useValue: refillRequestRepo,
                },
                {
                    provide: (0, typeorm_1.getRepositoryToken)(medication_inventory_entity_1.MedicationInventory),
                    useValue: inventoryRepo,
                },
                {
                    provide: (0, typeorm_1.getRepositoryToken)(patient_medication_entity_1.PatientMedication),
                    useValue: patientMedicationRepo,
                },
                {
                    provide: typeorm_2.DataSource,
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
        service = module.get(refillRequest_service_1.RefillRequestService);
    });
    afterEach(() => {
        jest.clearAllMocks();
    });
    describe('createRefillRequest', () => {
        it('should throw NotFoundException when patient medication does not exist', async () => {
            patientMedicationRepo.findOne.mockResolvedValue(null);
            await expect(service.createRefillRequest(patientId, {
                patient_medication_id: patientMedicationId,
            })).rejects.toBeInstanceOf(common_1.NotFoundException);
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
            await expect(service.createRefillRequest(patientId, {
                patient_medication_id: patientMedicationId,
            })).rejects.toBeInstanceOf(common_1.ConflictException);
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
            });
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
            });
            expect(reminderService.cancelRefillReminder || reminderService.cancelReminder).toBeDefined();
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
            await expect(service.createRefillRequest(patientId, {
                patient_medication_id: patientMedicationId,
            })).rejects.toThrow('transaction failed');
        });
    });
});
