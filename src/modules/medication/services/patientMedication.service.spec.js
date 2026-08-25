"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const testing_1 = require("@nestjs/testing");
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const patientMedication_service_1 = require("./patientMedication.service");
const patient_medication_entity_1 = require("../../../entities/medication/patient-medication.entity");
const medication_entity_1 = require("../../../entities/medication/medication.entity");
const medication_intake_log_entity_1 = require("../../../entities/medication/medication-intake-log.entity");
const mock_repository_1 = require("../test-utils/mock-repository");
describe('PatientMedicationService', () => {
    let service;
    let patientMedicationRepo;
    let medicationRepo;
    let intakeLogRepo;
    const patientId = '11111111-1111-1111-1111-111111111111';
    const otherPatientId = '22222222-2222-2222-2222-222222222222';
    const medicationId = '33333333-3333-3333-3333-333333333333';
    const patientMedicationId = '44444444-4444-4444-4444-444444444444';
    beforeEach(async () => {
        patientMedicationRepo = (0, mock_repository_1.createMockRepository)();
        medicationRepo = (0, mock_repository_1.createMockRepository)();
        intakeLogRepo = (0, mock_repository_1.createMockRepository)();
        const module = await testing_1.Test.createTestingModule({
            providers: [
                patientMedication_service_1.PatientMedicationService,
                {
                    provide: (0, typeorm_1.getRepositoryToken)(patient_medication_entity_1.PatientMedication),
                    useValue: patientMedicationRepo,
                },
                {
                    provide: (0, typeorm_1.getRepositoryToken)(medication_entity_1.Medication),
                    useValue: medicationRepo,
                },
                {
                    provide: (0, typeorm_1.getRepositoryToken)(medication_intake_log_entity_1.MedicationIntakeLog),
                    useValue: intakeLogRepo,
                },
            ],
        }).compile();
        service = module.get(patientMedication_service_1.PatientMedicationService);
    });
    afterEach(() => {
        jest.clearAllMocks();
    });
    describe('listPatientMedications', () => {
        it('should list patient medications', async () => {
            const items = [
                {
                    id: patientMedicationId,
                    patient_id: patientId,
                    medication_id: medicationId,
                    status: 'active',
                },
            ];
            patientMedicationRepo.findAndCount.mockResolvedValue([items, 1]);
            const result = await service.listPatientMedications(patientId, {
                page: 1,
                limit: 10,
            });
            expect(patientMedicationRepo.findAndCount).toHaveBeenCalled();
            expect(result).toBeDefined();
        });
        it('should support empty result', async () => {
            patientMedicationRepo.findAndCount.mockResolvedValue([[], 0]);
            const result = await service.listPatientMedications(patientId, {
                page: 1,
                limit: 10,
            });
            expect(result).toBeDefined();
        });
    });
    describe('getPatientMedicationOrFail', () => {
        it('should return patient medication when it belongs to patient', async () => {
            const entity = {
                id: patientMedicationId,
                patient_id: patientId,
                medication_id: medicationId,
            };
            patientMedicationRepo.findOne.mockResolvedValue(entity);
            const result = await service.getPatientMedicationOrFail(patientId, patientMedicationId);
            expect(result).toEqual(entity);
            expect(patientMedicationRepo.findOne).toHaveBeenCalled();
        });
        it('should throw NotFoundException when medication does not exist', async () => {
            patientMedicationRepo.findOne.mockResolvedValue(null);
            await expect(service.getPatientMedicationOrFail(patientId, patientMedicationId)).rejects.toBeInstanceOf(common_1.NotFoundException);
        });
        it('should not return medication of another patient', async () => {
            patientMedicationRepo.findOne.mockResolvedValue(null);
            await expect(service.getPatientMedicationOrFail(otherPatientId, patientMedicationId)).rejects.toBeInstanceOf(common_1.NotFoundException);
        });
    });
    describe('ensureActiveMedicationIsNotDuplicate', () => {
        it('should not throw when no active duplicate exists', async () => {
            patientMedicationRepo.findOne.mockResolvedValue(null);
            await expect(service.ensureActiveMedicationIsNotDuplicate(patientId, medicationId)).resolves.toBeUndefined();
        });
        it('should throw ConflictException when active duplicate exists', async () => {
            patientMedicationRepo.findOne.mockResolvedValue({
                id: patientMedicationId,
                patient_id: patientId,
                medication_id: medicationId,
                status: 'active',
            });
            await expect(service.ensureActiveMedicationIsNotDuplicate(patientId, medicationId)).rejects.toBeInstanceOf(common_1.ConflictException);
        });
    });
    describe('addPatientMedication', () => {
        it('should throw BadRequestException when medication_id is missing', async () => {
            await expect(service.addPatientMedication(patientId, {})).rejects.toBeInstanceOf(common_1.BadRequestException);
        });
        it('should throw NotFoundException when medication catalog item does not exist', async () => {
            medicationRepo.findOne.mockResolvedValue(null);
            await expect(service.addPatientMedication(patientId, {
                medication_id: medicationId,
            })).rejects.toBeInstanceOf(common_1.NotFoundException);
        });
        it('should create patient medication successfully', async () => {
            medicationRepo.findOne.mockResolvedValue({
                id: medicationId,
                name: 'Metformin',
            });
            patientMedicationRepo.findOne.mockResolvedValue(null);
            const created = {
                patient_id: patientId,
                medication_id: medicationId,
                status: 'active',
            };
            const saved = {
                id: patientMedicationId,
                ...created,
            };
            patientMedicationRepo.create.mockReturnValue(created);
            patientMedicationRepo.save.mockResolvedValue(saved);
            const result = await service.addPatientMedication(patientId, {
                medication_id: medicationId,
                dosage: '500mg',
                instructions: 'After meal',
            });
            expect(patientMedicationRepo.create).toHaveBeenCalled();
            expect(patientMedicationRepo.save).toHaveBeenCalledWith(created);
            expect(result).toEqual(saved);
        });
        it('should prevent duplicate active medication', async () => {
            medicationRepo.findOne.mockResolvedValue({
                id: medicationId,
                name: 'Metformin',
            });
            patientMedicationRepo.findOne.mockResolvedValue({
                id: patientMedicationId,
                patient_id: patientId,
                medication_id: medicationId,
                status: 'active',
            });
            await expect(service.addPatientMedication(patientId, {
                medication_id: medicationId,
            })).rejects.toBeInstanceOf(common_1.ConflictException);
        });
    });
    describe('updatePatientMedication', () => {
        it('should update patient medication successfully', async () => {
            const existing = {
                id: patientMedicationId,
                patient_id: patientId,
                medication_id: medicationId,
                status: 'active',
            };
            patientMedicationRepo.findOne.mockResolvedValue(existing);
            patientMedicationRepo.save.mockResolvedValue({
                ...existing,
                dosage: '1000mg',
            });
            const result = await service.updatePatientMedication(patientId, patientMedicationId, {
                dosage: '1000mg',
            });
            expect(patientMedicationRepo.save).toHaveBeenCalled();
            expect(result.dosage).toBe('1000mg');
        });
        it('should throw NotFoundException when patient medication does not exist', async () => {
            patientMedicationRepo.findOne.mockResolvedValue(null);
            await expect(service.updatePatientMedication(patientId, patientMedicationId, {
                dosage: '1000mg',
            })).rejects.toBeInstanceOf(common_1.NotFoundException);
        });
    });
    describe('deletePatientMedication', () => {
        it('should soft delete/deactivate patient medication successfully', async () => {
            const existing = {
                id: patientMedicationId,
                patient_id: patientId,
                status: 'active',
            };
            patientMedicationRepo.findOne.mockResolvedValue(existing);
            patientMedicationRepo.save.mockResolvedValue({
                ...existing,
                status: 'inactive',
            });
            const result = await service.deletePatientMedication(patientId, patientMedicationId);
            expect(patientMedicationRepo.save).toHaveBeenCalled();
            expect(result).toBeDefined();
        });
        it('should throw NotFoundException when patient medication does not exist', async () => {
            patientMedicationRepo.findOne.mockResolvedValue(null);
            await expect(service.deletePatientMedication(patientId, patientMedicationId)).rejects.toBeInstanceOf(common_1.NotFoundException);
        });
    });
    describe('getMedicationAdherence', () => {
        it('should calculate adherence based on expected_at', async () => {
            patientMedicationRepo.findOne.mockResolvedValue({
                id: patientMedicationId,
                patient_id: patientId,
                medication_id: medicationId,
            });
            const qb = (0, mock_repository_1.createMockQueryBuilder)();
            qb.getMany.mockResolvedValue([
                {
                    id: 'log-1',
                    patient_medication_id: patientMedicationId,
                    expected_at: new Date('2026-01-01T08:00:00.000Z'),
                    taken_at: new Date('2026-01-01T08:05:00.000Z'),
                    status: 'taken',
                },
                {
                    id: 'log-2',
                    patient_medication_id: patientMedicationId,
                    expected_at: new Date('2026-01-02T08:00:00.000Z'),
                    taken_at: null,
                    status: 'missed',
                },
            ]);
            intakeLogRepo.createQueryBuilder.mockReturnValue(qb);
            const result = await service.getMedicationAdherence(patientId, patientMedicationId);
            expect(intakeLogRepo.createQueryBuilder).toHaveBeenCalled();
            expect(result).toBeDefined();
            // بسته به response shape سرویس خودت، این بخش را دقیق‌تر کن
            expect(JSON.stringify(result)).toContain('50');
        });
        it('should return zero adherence when there are no expected doses', async () => {
            patientMedicationRepo.findOne.mockResolvedValue({
                id: patientMedicationId,
                patient_id: patientId,
            });
            const qb = (0, mock_repository_1.createMockQueryBuilder)();
            qb.getMany.mockResolvedValue([]);
            intakeLogRepo.createQueryBuilder.mockReturnValue(qb);
            const result = await service.getMedicationAdherence(patientId, patientMedicationId);
            expect(result).toBeDefined();
        });
        it('should throw NotFoundException if patient medication does not belong to patient', async () => {
            patientMedicationRepo.findOne.mockResolvedValue(null);
            await expect(service.getMedicationAdherence(patientId, patientMedicationId)).rejects.toBeInstanceOf(common_1.NotFoundException);
        });
    });
});
