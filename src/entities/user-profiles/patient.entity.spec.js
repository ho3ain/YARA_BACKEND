"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const typeorm_1 = require("typeorm");
const patient_entity_1 = require("./patient.entity");
describe('Patient entity identity invariants', () => {
    it('allows a Patient without a User account', () => {
        const column = (0, typeorm_1.getMetadataArgsStorage)().columns.find((item) => item.target === patient_entity_1.Patient && item.propertyName === 'user_id');
        expect(column?.options.nullable).toBe(true);
    });
    it('enforces one linked Patient per non-null user_id', () => {
        const index = (0, typeorm_1.getMetadataArgsStorage)().indices.find((item) => item.target === patient_entity_1.Patient && item.name === 'UQ_patients_user_id');
        expect(index?.unique).toBe(true);
        expect(index?.where).toBe('"user_id" IS NOT NULL');
    });
    it('preserves Patient data when its optional User is deleted', () => {
        const relation = (0, typeorm_1.getMetadataArgsStorage)().relations.find((item) => item.target === patient_entity_1.Patient && item.propertyName === 'user');
        expect(relation?.options.nullable).toBe(true);
        expect(relation?.options.onDelete).toBe('SET NULL');
    });
    it('keeps legacy is_self but does not default new dependents to self', () => {
        const column = (0, typeorm_1.getMetadataArgsStorage)().columns.find((item) => item.target === patient_entity_1.Patient && item.propertyName === 'is_self');
        expect(column?.options.default).toBe(false);
    });
});
