"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const class_transformer_1 = require("class-transformer");
const class_validator_1 = require("class-validator");
const add_patient_caregiver_dto_1 = require("../dto/add-patient-caregiver.dto");
const caregiver_permission_enum_1 = require("./caregiver-permission.enum");
describe('CaregiverPermission registry', () => {
    it.each([
        ['view_profile', caregiver_permission_enum_1.CaregiverPermission.VIEW_PROFILE],
        ['VIEW_MEDICATIONS', caregiver_permission_enum_1.CaregiverPermission.VIEW_MEDICATIONS],
        [' edit_measurements ', caregiver_permission_enum_1.CaregiverPermission.EDIT_MEASUREMENTS],
    ])('normalizes compatible permission %s', (input, expected) => {
        expect((0, caregiver_permission_enum_1.normalizeCaregiverPermission)(input)).toBe(expected);
    });
    it.each([undefined, null, '', 'manage_prescriptions', 'unknown'])('rejects unknown permission %p', (input) => {
        expect((0, caregiver_permission_enum_1.normalizeCaregiverPermission)(input)).toBeNull();
    });
    it('accepts and normalizes valid DTO permissions', async () => {
        const dto = (0, class_transformer_1.plainToInstance)(add_patient_caregiver_dto_1.AddPatientCaregiverDto, {
            caregiver_id: '5f8f0eb1-1ba6-4f4e-b98b-42f973c54e11',
            permissions: ['VIEW_MEDICATIONS', 'edit_medications'],
        });
        await expect((0, class_validator_1.validate)(dto)).resolves.toHaveLength(0);
        expect(dto.permissions).toEqual([
            caregiver_permission_enum_1.CaregiverPermission.VIEW_MEDICATIONS,
            caregiver_permission_enum_1.CaregiverPermission.EDIT_MEDICATIONS,
        ]);
    });
    it('rejects invalid DTO permissions', async () => {
        const dto = (0, class_transformer_1.plainToInstance)(add_patient_caregiver_dto_1.AddPatientCaregiverDto, {
            caregiver_id: '5f8f0eb1-1ba6-4f4e-b98b-42f973c54e11',
            permissions: ['view_medications', 'manage_prescriptions'],
        });
        expect(await (0, class_validator_1.validate)(dto)).not.toHaveLength(0);
    });
});
