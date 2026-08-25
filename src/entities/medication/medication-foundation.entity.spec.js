"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const typeorm_1 = require("typeorm");
const drug_interaction_entity_1 = require("./drug-interaction.entity");
const medication_adherence_entity_1 = require("./medication-adherence.entity");
const medication_inventory_entity_1 = require("./medication-inventory.entity");
const medication_plan_entity_1 = require("./medication-plan.entity");
const medication_entity_1 = require("./medication.entity");
const patient_medication_entity_1 = require("./patient-medication.entity");
const refill_request_entity_1 = require("./refill-request.entity");
const metadata = (0, typeorm_1.getMetadataArgsStorage)();
describe('Medication foundation entity contracts', () => {
    it('extends canonical Medication with catalog fields and category relation', () => {
        const columns = metadata.columns
            .filter((column) => column.target === medication_entity_1.Medication)
            .map((column) => column.propertyName);
        const categoryRelation = metadata.relations.find((relation) => relation.target === medication_entity_1.Medication &&
            relation.propertyName === 'category_ref');
        expect(columns).toEqual(expect.arrayContaining(['generic_name', 'dosage_form', 'category_id']));
        expect(categoryRelation?.options.onDelete).toBe('SET NULL');
    });
    it('enforces one active PatientMedication per patient/medication pair', () => {
        const index = metadata.indices.find((item) => item.target === patient_medication_entity_1.PatientMedication &&
            item.name === 'UQ_patient_medications_active');
        expect(index?.unique).toBe(true);
        expect(index?.where).toBe('"is_active" = true');
    });
    it('enforces canonical ordered DrugInteraction pairs', () => {
        const check = metadata.checks.find((item) => item.target === drug_interaction_entity_1.DrugInteraction &&
            item.name === 'CHK_drug_interactions_canonical_order');
        const index = metadata.indices.find((item) => item.target === drug_interaction_entity_1.DrugInteraction &&
            item.name === 'UQ_drug_interactions_canonical_pair');
        expect(check?.expression).toBe('"medication_a_id" < "medication_b_id"');
        expect(index?.unique).toBe(true);
    });
    it('keeps legacy plan expected_at nullable while occurrence owns expected time', () => {
        const planExpectedAt = metadata.columns.find((column) => column.target === medication_plan_entity_1.MedicationPlan &&
            column.propertyName === 'expected_at');
        const occurrenceExpectedAt = metadata.columns.find((column) => column.target === medication_adherence_entity_1.MedicationAdherence &&
            column.propertyName === 'expected_at');
        expect(planExpectedAt?.options.nullable).toBe(true);
        expect(occurrenceExpectedAt?.options.nullable).not.toBe(true);
    });
    it('enforces complete inventory ranges', () => {
        const names = metadata.checks
            .filter((item) => item.target === medication_inventory_entity_1.MedicationInventory)
            .map((item) => item.name);
        expect(names).toEqual(expect.arrayContaining([
            'CHK_medication_inventory_initial_positive',
            'CHK_medication_inventory_remaining_range',
            'CHK_medication_inventory_threshold_range',
        ]));
    });
    it('supports unassigned refill requests and one pending request per medication', () => {
        const pharmacyColumn = metadata.columns.find((column) => column.target === refill_request_entity_1.RefillRequest &&
            column.propertyName === 'pharmacy_id');
        const pharmacyRelation = metadata.relations.find((relation) => relation.target === refill_request_entity_1.RefillRequest &&
            relation.propertyName === 'pharmacy');
        const pendingIndex = metadata.indices.find((item) => item.target === refill_request_entity_1.RefillRequest &&
            item.name === 'UQ_refill_requests_pending_patient_medication');
        expect(pharmacyColumn?.options.nullable).toBe(true);
        expect(pharmacyRelation?.options.onDelete).toBe('SET NULL');
        expect(pendingIndex?.unique).toBe(true);
        expect(pendingIndex?.where).toBe('"status" = \'PENDING\'');
    });
});
