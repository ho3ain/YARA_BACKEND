"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const medicationAdherenceRisk_service_1 = require("../../medication/services/medicationAdherenceRisk.service");
const patientMedication_service_1 = require("../../medication/services/patientMedication.service");
const medicationAdherenceAnalytics_service_1 = require("./medicationAdherenceAnalytics.service");
describe('single MedicationAdherence analytics projection', () => {
    it('calculates one deterministic score from canonical projection counts', async () => {
        const query = {
            getRecordsBetweenDates: jest.fn().mockResolvedValue([]),
            getStatusCounts: jest.fn().mockResolvedValue({
                taken: 1,
                late: 1,
                missed: 0,
                skipped: 1,
                pending: 1,
                total: 4,
            }),
        };
        const analytics = new medicationAdherenceAnalytics_service_1.MedicationAdherenceAnalyticsService(query);
        const result = await analytics.getPeriodSummary('pm1', new Date('2026-08-01T00:00:00Z'), new Date('2026-08-31T23:59:59Z'));
        expect(result.score).toBe(75);
        expect(result.skipped).toBe(1);
        expect(result.pending).toBe(1);
    });
    it('makes PatientMedication and risk paths delegate to the same analytics source', async () => {
        const canonicalSummary = {
            patient_medication_id: 'pm1',
            from: new Date(),
            to: new Date(),
            taken: 8,
            late: 1,
            missed: 1,
            skipped: 1,
            pending: 0,
            total: 11,
            score: 85,
            current_streak: 3,
            level: 'GOOD',
        };
        const getPeriodSummary = jest.fn().mockResolvedValue(canonicalSummary);
        const analytics = {
            getPeriodSummary,
        };
        const patientMedicationService = new patientMedication_service_1.PatientMedicationService({
            findOne: jest.fn().mockResolvedValue({
                patient_medication_id: 'pm1',
                patient_id: 'p1',
            }),
        }, {}, {}, analytics);
        const riskService = new medicationAdherenceRisk_service_1.MedicationAdherenceRiskService(analytics);
        const [patientView, riskView] = await Promise.all([
            patientMedicationService.getMedicationAdherence('p1', 'pm1', 30),
            riskService.evaluateRisk('pm1'),
        ]);
        expect(patientView.adherence_rate).toBe(85);
        expect(riskView.adherence_rate).toBe(0.85);
        expect(getPeriodSummary).toHaveBeenCalledTimes(2);
    });
});
