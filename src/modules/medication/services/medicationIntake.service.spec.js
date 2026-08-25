"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const testing_1 = require("@nestjs/testing");
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const medicationIntake_service_1 = require("./medicationIntake.service");
const medication_intake_log_entity_1 = require("../../../entities/medication/medication-intake-log.entity");
const patient_medication_entity_1 = require("../../../entities/medication/patient-medication.entity");
const medication_inventory_entity_1 = require("../../../entities/medication/medication-inventory.entity");
const mock_repository_1 = require("../test-utils/mock-repository");
describe('MedicationIntakeService', () => {
    let service;
    let intakeLogRepo;
    let patientMedicationRepo;
    let inventoryRepo;
    const patientId = '11111111-1111-1111-1111-111111111111';
    const patientMedicationId = '22222222-2222-2222-2222-222222222222';
    const streakService = {
        recordTakenDose: jest.fn(),
        recordMissedDose: jest.fn(),
    };
    beforeEach(async () => {
        intakeLogRepo = (0, mock_repository_1.createMockRepository)();
        patientMedicationRepo = (0, mock_repository_1.createMockRepository)();
        inventoryRepo = (0, mock_repository_1.createMockRepository)();
        const module = await testing_1.Test.createTestingModule({
            providers: [
                medicationIntake_service_1.MedicationIntakeService,
                {
                    provide: (0, typeorm_1.getRepositoryToken)(medication_intake_log_entity_1.MedicationIntakeLog),
                    useValue: intakeLogRepo,
                },
                {
                    provide: (0, typeorm_1.getRepositoryToken)(patient_medication_entity_1.PatientMedication),
                    useValue: patientMedicationRepo,
                },
                {
                    provide: (0, typeorm_1.getRepositoryToken)(medication_inventory_entity_1.MedicationInventory),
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
        service = module.get(medicationIntake_service_1.MedicationIntakeService);
    });
    afterEach(() => {
        jest.clearAllMocks();
    });
    describe('recordIntake', () => {
        it('should throw BadRequestException when patient medication id is missing', async () => {
            await expect(service.recordIntake(patientId, {
                status: 'taken',
            })).rejects.toBeInstanceOf(common_1.BadRequestException);
        });
        it('should throw NotFoundException when patient medication does not exist', async () => {
            patientMedicationRepo.findOne.mockResolvedValue(null);
            await expect(service.recordIntake(patientId, {
                patient_medication_id: patientMedicationId,
                status: 'taken',
            })).rejects.toBeInstanceOf(common_1.NotFoundException);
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
            });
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
            });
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
            });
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
            });
            expect(streakService.recordMissedDose).toHaveBeenCalledWith(patientMedicationId);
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
            });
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
            const result = await service.listIntakeLogs(patientId, patientMedicationId, {
                page: 1,
                limit: 10,
            });
            expect(intakeLogRepo.findAndCount).toHaveBeenCalled();
            expect(result).toBeDefined();
        });
        it('should throw NotFoundException if patient medication does not exist', async () => {
            patientMedicationRepo.findOne.mockResolvedValue(null);
            await expect(service.listIntakeLogs(patientId, patientMedicationId, {
                page: 1,
                limit: 10,
            })).rejects.toBeInstanceOf(common_1.NotFoundException);
        });
    });
});
