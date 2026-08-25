"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const medicationIntakeStatus_enum_1 = require("../../medication/utils/medicationIntakeStatus.enum");
const medication_adherence_contract_1 = require("./medication-adherence.contract");
const adherence_status_enum_1 = require("../enums/adherence-status.enum");
const expectedAt = new Date('2026-08-23T08:00:00Z');
const base = {
    patientMedicationId: 'pm1',
    medicationPlanId: 'plan1',
    expectedAt,
};
describe('canonical adherence status contract', () => {
    it('preserves the established 30-minute Taken/Late threshold', () => {
        expect(medication_adherence_contract_1.ADHERENCE_LATE_THRESHOLD_MINUTES).toBe(30);
        expect((0, medication_adherence_contract_1.classifyTakenAdherence)(expectedAt, new Date('2026-08-23T08:30:00Z'))).toBe(adherence_status_enum_1.AdherenceStatus.TAKEN);
        expect((0, medication_adherence_contract_1.classifyTakenAdherence)(expectedAt, new Date('2026-08-23T08:31:00Z'))).toBe(adherence_status_enum_1.AdherenceStatus.LATE);
    });
    it.each([
        [
            medicationIntakeStatus_enum_1.MedicationIntakeStatus.TAKEN,
            '2026-08-23T08:10:00Z',
            adherence_status_enum_1.AdherenceStatus.TAKEN,
        ],
        [
            medicationIntakeStatus_enum_1.MedicationIntakeStatus.TAKEN,
            '2026-08-23T09:00:00Z',
            adherence_status_enum_1.AdherenceStatus.LATE,
        ],
        [medicationIntakeStatus_enum_1.MedicationIntakeStatus.MISSED, null, adherence_status_enum_1.AdherenceStatus.MISSED],
        [medicationIntakeStatus_enum_1.MedicationIntakeStatus.SKIPPED, null, adherence_status_enum_1.AdherenceStatus.SKIPPED],
    ])('projects %s to %s', (intakeStatus, takenAt, expected) => {
        expect((0, medication_adherence_contract_1.projectIntakeStatus)({
            ...base,
            intakeStatus,
            takenAt: takenAt ? new Date(takenAt) : null,
        })).toBe(expected);
    });
    it('uses PENDING only when no operational action exists', () => {
        expect((0, medication_adherence_contract_1.projectIntakeStatus)(base)).toBe(adherence_status_enum_1.AdherenceStatus.PENDING);
    });
});
