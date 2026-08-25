"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const symptomLegacyMapping_service_1 = require("./symptomLegacyMapping.service");
const symptomPlan_entity_1 = require("../../../entities/symptom/symptomPlan.entity");
describe('SymptomLegacyMappingService', () => {
    const buildService = (overrides) => {
        const legacyRepo = {
            findOne: jest.fn(async () => overrides.legacy ?? null),
        };
        const healthRepo = {
            findOne: jest.fn(async () => null),
        };
        const planRepo = {
            findOne: jest.fn(async () => overrides.plan ?? null),
        };
        const logRepo = {
            findOne: jest.fn(async () => overrides.existingLog ?? null),
            create: jest.fn((value) => value),
            save: jest.fn(async (value) => ({
                log_id: 'log-mapped',
                ...value,
            })),
        };
        const patientRepo = {
            findOne: jest.fn(async () => overrides.patient ?? null),
        };
        return {
            service: new symptomLegacyMapping_service_1.SymptomLegacyMappingService(legacyRepo, healthRepo, planRepo, logRepo, patientRepo),
            logRepo,
        };
    };
    const baseLegacy = () => ({
        patient_symptom_id: 'ps-1',
        patient_id: 'p1',
        symptom_name: 'Headache',
        severity: 4,
        notes: null,
        recorded_at: new Date('2026-08-20T10:00:00Z'),
    });
    it('quarantines rows with null severity', async () => {
        const { service } = buildService({
            legacy: { ...baseLegacy(), severity: null },
        });
        const result = await service.mapPatientSymptom('ps-1');
        expect(result.status).toBe('quarantined');
        expect(result.reason).toMatch(/null/);
    });
    it('quarantines rows with severity outside [0, 10]', async () => {
        const { service } = buildService({
            legacy: { ...baseLegacy(), severity: 15 },
        });
        const result = await service.mapPatientSymptom('ps-1');
        expect(result.status).toBe('quarantined');
        expect(result.reason).toMatch(/\[0, 10\]/);
    });
    it('is idempotent when a SymptomLog already references the legacy row', async () => {
        const { service } = buildService({
            legacy: baseLegacy(),
            existingLog: {
                log_id: 'log-already',
                plan_id: 'plan-1',
                patient_id: 'p1',
                recorded_by_user_id: 'u1',
                user_id: 'u1',
                profile_id: 'p1',
                logged_at: new Date(),
                log_day: '2026-08-20',
                timezone: 'UTC',
                mood_score: null,
                note: null,
                legacy_source: 'patient_symptom',
                legacy_source_id: 'ps-1',
                created_at: new Date(),
            },
        });
        const result = await service.mapPatientSymptom('ps-1');
        expect(result.status).toBe('ok');
        expect(result.target?.symptom_log_id).toBe('log-already');
    });
    it('quarantines when no SymptomPlan references the legacy row', async () => {
        const { service } = buildService({
            legacy: baseLegacy(),
            plan: null,
            patient: { patient_id: 'p1', user_id: 'u1' },
        });
        const result = await service.mapPatientSymptom('ps-1');
        expect(result.status).toBe('quarantined');
        expect(result.reason).toMatch(/SymptomPlan/);
    });
    it('maps a valid legacy row to a new SymptomLog with provenance', async () => {
        const { service, logRepo } = buildService({
            legacy: baseLegacy(),
            plan: {
                plan_id: 'plan-1',
                patient_id: 'p1',
                created_by_user_id: 'u1',
                user_id: 'u1',
                profile_id: 'p1',
                frequency_type: symptomPlan_entity_1.SymptomFrequencyType.DAILY,
                frequency_config: null,
                default_baseline: null,
                cycle_on_days: null,
                cycle_off_days: null,
                timezone: 'UTC',
                active: true,
                start_date: '2026-08-20',
                end_date: null,
                legacy_source: 'patient_symptom',
                legacy_source_id: 'ps-1',
                created_at: new Date(),
                updated_at: new Date(),
            },
            patient: { patient_id: 'p1', user_id: 'u1' },
        });
        const result = await service.mapPatientSymptom('ps-1');
        expect(result.status).toBe('ok');
        expect(result.target?.symptom_log_id).toBe('log-mapped');
        expect(logRepo.save).toHaveBeenCalledWith(expect.objectContaining({
            legacy_source: 'patient_symptom',
            legacy_source_id: 'ps-1',
        }));
    });
    it('quarantines PatientHealthLog.mood that is a free-text label', async () => {
        const { service } = buildService({});
        const result = await service.reconcileHealthLogMood('hl-1');
        expect(result.status).toBe('quarantined');
        expect(result.mood_score).toBeNull();
    });
});
