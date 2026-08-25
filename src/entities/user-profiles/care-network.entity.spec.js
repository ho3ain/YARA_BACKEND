"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const typeorm_1 = require("typeorm");
const caregiver_invite_entity_1 = require("./caregiver-invite.entity");
const patient_caregiver_audit_logs_entity_1 = require("./patient-caregiver-audit-logs.entity");
const patient_caregiver_entity_1 = require("./patient-caregiver.entity");
describe('Care Network entity contracts', () => {
    it('uses only id as the persisted caregiver invite identifier', () => {
        const columns = (0, typeorm_1.getMetadataArgsStorage)()
            .columns.filter((column) => column.target === caregiver_invite_entity_1.CaregiverInvite)
            .map((column) => column.propertyName);
        expect(columns).toContain('id');
        expect(columns).not.toContain('invite_id');
    });
    it('backs caregiver invites with a Patient relation and restrictive delete', () => {
        const relation = (0, typeorm_1.getMetadataArgsStorage)().relations.find((item) => item.target === caregiver_invite_entity_1.CaregiverInvite && item.propertyName === 'patient');
        const join = (0, typeorm_1.getMetadataArgsStorage)().joinColumns.find((item) => item.target === caregiver_invite_entity_1.CaregiverInvite && item.propertyName === 'patient');
        expect(relation?.options.onDelete).toBe('RESTRICT');
        expect(join?.name).toBe('patient_id');
    });
    it('retains audit subject and nulls optional actor/caregiver on delete', () => {
        const relations = (0, typeorm_1.getMetadataArgsStorage)().relations.filter((item) => item.target === patient_caregiver_audit_logs_entity_1.PatientCaregiverAuditLog);
        const byProperty = Object.fromEntries(relations.map((relation) => [relation.propertyName, relation.options]));
        expect(byProperty.patient.onDelete).toBe('RESTRICT');
        expect(byProperty.caregiver.onDelete).toBe('SET NULL');
        expect(byProperty.actor.onDelete).toBe('SET NULL');
    });
    it('keeps one historical relationship row per Patient/Caregiver pair', () => {
        const primaryColumns = (0, typeorm_1.getMetadataArgsStorage)()
            .columns.filter((column) => column.target === patient_caregiver_entity_1.PatientCaregiver && column.options.primary === true)
            .map((column) => column.propertyName)
            .sort();
        expect(primaryColumns).toEqual(['caregiver_id', 'patient_id']);
    });
});
