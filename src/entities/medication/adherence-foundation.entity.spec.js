"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const typeorm_1 = require("typeorm");
const medication_adherence_entity_1 = require("./medication-adherence.entity");
const medication_intake_log_entity_1 = require("./medication-intake-log.entity");
const metadata = (0, typeorm_1.getMetadataArgsStorage)();
describe('Medication intake/adherence entity contracts', () => {
    it('keeps Intake Log as operational source with optional Plan reference', () => {
        const planColumn = metadata.columns.find((item) => item.target === medication_intake_log_entity_1.MedicationIntakeLog &&
            item.propertyName === 'medication_plan_id');
        const takenAt = metadata.columns.find((item) => item.target === medication_intake_log_entity_1.MedicationIntakeLog && item.propertyName === 'taken_at');
        const relation = metadata.relations.find((item) => item.target === medication_intake_log_entity_1.MedicationIntakeLog &&
            item.propertyName === 'medication_plan');
        expect(planColumn?.options.nullable).toBe(true);
        expect(takenAt?.options.nullable).toBe(true);
        expect(relation?.options.onDelete).toBe('SET NULL');
    });
    it('backs Adherence projection with PatientMedication and Plan relations', () => {
        const relations = metadata.relations.filter((item) => item.target === medication_adherence_entity_1.MedicationAdherence);
        const byProperty = Object.fromEntries(relations.map((relation) => [relation.propertyName, relation.options]));
        const joins = metadata.joinColumns
            .filter((item) => item.target === medication_adherence_entity_1.MedicationAdherence)
            .map((item) => item.name);
        expect(byProperty.patient_medication.onDelete).toBe('CASCADE');
        expect(byProperty.medication_plan.onDelete).toBe('CASCADE');
        expect(joins).toEqual(expect.arrayContaining(['patient_medication_id', 'medication_plan_id']));
    });
    it('keeps expected_at required on the rebuildable Adherence projection', () => {
        const expectedAt = metadata.columns.find((item) => item.target === medication_adherence_entity_1.MedicationAdherence &&
            item.propertyName === 'expected_at');
        expect(expectedAt?.options.nullable).not.toBe(true);
    });
});
