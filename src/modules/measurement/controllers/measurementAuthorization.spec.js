"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const common_1 = require("@nestjs/common");
const user_role_enum_1 = require("../../auth/enums/user-role.enum");
const caregiver_permission_enum_1 = require("../../userProfile/enums/caregiver-permission.enum");
const measurement_source_enum_1 = require("../enums/measurement-source.enum");
const measurementPlan_controller_1 = require("./measurementPlan.controller");
const measurementRecord_controller_1 = require("./measurementRecord.controller");
const actor = { sub: 'u1', user_id: 'u1', role: user_role_enum_1.UserRole.CAREGIVER };
const patient = { patient_id: 'p2' };
describe('Measurement Patient authorization', () => {
    it('requires edit_measurements before creating a Record', async () => {
        const access = {
            resolvePatientForActor: jest.fn().mockResolvedValue(patient),
        };
        const records = { create: jest.fn().mockResolvedValue({}) };
        const controller = new measurementRecord_controller_1.MeasurementRecordController(records, access);
        await controller.create(actor, {
            patient_id: 'p2',
            measurement_definition_id: 'd1',
            source: measurement_source_enum_1.MeasurementSource.MANUAL,
            entered_unit_code: 'kg',
            components: [{ component_key: 'value', value: 70 }],
        });
        expect(access.resolvePatientForActor).toHaveBeenCalledWith(actor, 'p2', caregiver_permission_enum_1.CaregiverPermission.EDIT_MEASUREMENTS);
    });
    it('requires view_measurements before listing Plans', async () => {
        const access = {
            resolvePatientForActor: jest.fn().mockResolvedValue(patient),
        };
        const plans = { list: jest.fn().mockResolvedValue([]) };
        const controller = new measurementPlan_controller_1.MeasurementPlanController(plans, access);
        await controller.list(actor, { patient_id: 'p2' });
        expect(access.resolvePatientForActor).toHaveBeenCalledWith(actor, 'p2', caregiver_permission_enum_1.CaregiverPermission.VIEW_MEASUREMENTS);
    });
    it('does not call Measurement service after unauthorized access', async () => {
        const access = {
            resolvePatientForActor: jest
                .fn()
                .mockRejectedValue(new common_1.ForbiddenException()),
        };
        const records = { list: jest.fn() };
        const controller = new measurementRecord_controller_1.MeasurementRecordController(records, access);
        await expect(controller.list(actor, { patient_id: 'p2' })).rejects.toThrow(common_1.ForbiddenException);
        expect(records.list).not.toHaveBeenCalled();
    });
});
