"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const common_1 = require("@nestjs/common");
jest.mock('../services/patientMedication.service', () => ({
    PatientMedicationService: class PatientMedicationService {
    },
}));
const patientMedication_controller_1 = require("./patientMedication.controller");
const user_role_enum_1 = require("../../auth/enums/user-role.enum");
const caregiver_permission_enum_1 = require("../../userProfile/enums/caregiver-permission.enum");
const actor = { sub: 'u1', user_id: 'u1', role: user_role_enum_1.UserRole.CAREGIVER };
describe('PatientMedicationController access mapping', () => {
    const medicationService = {
        listPatientMedications: jest.fn(),
        addPatientMedication: jest.fn(),
    };
    const patientAccess = {
        resolvePatientIdForActor: jest.fn(),
    };
    const controller = new patientMedication_controller_1.PatientMedicationController(medicationService, patientAccess);
    beforeEach(() => jest.clearAllMocks());
    it('requires view permission for managed medication reads', async () => {
        patientAccess.resolvePatientIdForActor.mockResolvedValue('p2');
        await controller.list(actor, { patient_id: 'p2' });
        expect(patientAccess.resolvePatientIdForActor).toHaveBeenCalledWith(actor, 'p2', caregiver_permission_enum_1.CaregiverPermission.VIEW_MEDICATIONS);
    });
    it('requires edit permission for managed medication writes', async () => {
        patientAccess.resolvePatientIdForActor.mockResolvedValue('p2');
        await controller.create(actor, { patient_id: 'p2' }, { medication_id: 'm1' });
        expect(patientAccess.resolvePatientIdForActor).toHaveBeenCalledWith(actor, 'p2', caregiver_permission_enum_1.CaregiverPermission.EDIT_MEDICATIONS);
    });
    it('does not call domain business logic when access is denied', async () => {
        patientAccess.resolvePatientIdForActor.mockRejectedValue(new common_1.ForbiddenException());
        await expect(controller.list(actor, { patient_id: 'p2' })).rejects.toThrow(common_1.ForbiddenException);
        expect(medicationService.listPatientMedications).not.toHaveBeenCalled();
    });
});
