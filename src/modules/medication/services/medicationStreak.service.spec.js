"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const testing_1 = require("@nestjs/testing");
const typeorm_1 = require("@nestjs/typeorm");
const medicationStreak_service_1 = require("./medicationStreak.service");
const medication_streak_entity_1 = require("../../../entities/medication/medication-streak.entity");
const mock_repository_1 = require("../test-utils/mock-repository");
describe('MedicationStreakService', () => {
    let service;
    let streakRepo;
    const patientMedicationId = '11111111-1111-1111-1111-111111111111';
    beforeEach(async () => {
        streakRepo = (0, mock_repository_1.createMockRepository)();
        const module = await testing_1.Test.createTestingModule({
            providers: [
                medicationStreak_service_1.MedicationStreakService,
                {
                    provide: (0, typeorm_1.getRepositoryToken)(medication_streak_entity_1.MedicationStreak),
                    useValue: streakRepo,
                },
            ],
        }).compile();
        service = module.get(medicationStreak_service_1.MedicationStreakService);
    });
    afterEach(() => {
        jest.clearAllMocks();
    });
    describe('recordTakenDose / update streak', () => {
        it('should create new streak when no streak exists', async () => {
            streakRepo.findOne.mockResolvedValue(null);
            const created = {
                patient_medication_id: patientMedicationId,
                current_streak: 1,
                longest_streak: 1,
                last_taken_date: new Date('2026-01-01T08:00:00.000Z'),
            };
            streakRepo.create.mockReturnValue(created);
            streakRepo.save.mockResolvedValue(created);
            const result = await service.recordTakenDose(patientMedicationId, new Date('2026-01-01T08:00:00.000Z'));
            expect(streakRepo.create).toHaveBeenCalled();
            expect(streakRepo.save).toHaveBeenCalled();
            expect(result.current_streak).toBe(1);
            expect(result.longest_streak).toBe(1);
        });
        it('should increment streak when dose is taken next UTC day', async () => {
            const existing = {
                id: 'streak-id',
                patient_medication_id: patientMedicationId,
                current_streak: 2,
                longest_streak: 5,
                last_taken_date: new Date('2026-01-01T23:30:00.000Z'),
            };
            streakRepo.findOne.mockResolvedValue(existing);
            streakRepo.save.mockImplementation(async (entity) => entity);
            const result = await service.recordTakenDose(patientMedicationId, new Date('2026-01-02T00:30:00.000Z'));
            expect(result.current_streak).toBe(3);
            expect(result.longest_streak).toBe(5);
        });
        it('should not increment streak twice on the same UTC day', async () => {
            const existing = {
                id: 'streak-id',
                patient_medication_id: patientMedicationId,
                current_streak: 2,
                longest_streak: 5,
                last_taken_date: new Date('2026-01-01T08:00:00.000Z'),
            };
            streakRepo.findOne.mockResolvedValue(existing);
            streakRepo.save.mockImplementation(async (entity) => entity);
            const result = await service.recordTakenDose(patientMedicationId, new Date('2026-01-01T22:00:00.000Z'));
            expect(result.current_streak).toBe(2);
            expect(result.longest_streak).toBe(5);
        });
        it('should reset streak when there is a gap greater than one day', async () => {
            const existing = {
                id: 'streak-id',
                patient_medication_id: patientMedicationId,
                current_streak: 10,
                longest_streak: 10,
                last_taken_date: new Date('2026-01-01T08:00:00.000Z'),
            };
            streakRepo.findOne.mockResolvedValue(existing);
            streakRepo.save.mockImplementation(async (entity) => entity);
            const result = await service.recordTakenDose(patientMedicationId, new Date('2026-01-04T08:00:00.000Z'));
            expect(result.current_streak).toBe(1);
            expect(result.longest_streak).toBe(10);
        });
        it('should update longest streak when current streak exceeds it', async () => {
            const existing = {
                id: 'streak-id',
                patient_medication_id: patientMedicationId,
                current_streak: 5,
                longest_streak: 5,
                last_taken_date: new Date('2026-01-01T08:00:00.000Z'),
            };
            streakRepo.findOne.mockResolvedValue(existing);
            streakRepo.save.mockImplementation(async (entity) => entity);
            const result = await service.recordTakenDose(patientMedicationId, new Date('2026-01-02T08:00:00.000Z'));
            expect(result.current_streak).toBe(6);
            expect(result.longest_streak).toBe(6);
        });
    });
    describe('recordMissedDose', () => {
        it('should reset current streak when dose is missed', async () => {
            const existing = {
                id: 'streak-id',
                patient_medication_id: patientMedicationId,
                current_streak: 5,
                longest_streak: 7,
            };
            streakRepo.findOne.mockResolvedValue(existing);
            streakRepo.save.mockImplementation(async (entity) => entity);
            const result = await service.recordMissedDose(patientMedicationId);
            expect(result.current_streak).toBe(0);
            expect(result.longest_streak).toBe(7);
        });
        it('should create empty streak when missed dose and no streak exists', async () => {
            streakRepo.findOne.mockResolvedValue(null);
            const created = {
                patient_medication_id: patientMedicationId,
                current_streak: 0,
                longest_streak: 0,
            };
            streakRepo.create.mockReturnValue(created);
            streakRepo.save.mockResolvedValue(created);
            const result = await service.recordMissedDose(patientMedicationId);
            expect(result.current_streak).toBe(0);
            expect(result.longest_streak).toBe(0);
        });
    });
});
