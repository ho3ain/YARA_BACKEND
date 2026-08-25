"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const common_1 = require("@nestjs/common");
const user_role_enum_1 = require("../../auth/enums/user-role.enum");
const caregiver_permission_enum_1 = require("../../userProfile/enums/caregiver-permission.enum");
const activity_frequency_type_enum_1 = require("../enums/activity-frequency-type.enum");
const activityPlan_controller_1 = require("./activityPlan.controller");
const actor = { sub: 'u1', user_id: 'u1', role: user_role_enum_1.UserRole.CAREGIVER };
describe('Activity authorization', () => {
    it('requires edit_activities for managed Plan creation', async () => {
        const access = {
            resolvePatientForActor: jest.fn().mockResolvedValue({ patient_id: 'p2' }),
        };
        const plans = { createPlan: jest.fn().mockResolvedValue({}) };
        const controller = new activityPlan_controller_1.ActivityPlanController(plans, access);
        await controller.create(actor, {
            patient_id: 'p2',
            frequency_type: activity_frequency_type_enum_1.ActivityFrequencyType.AS_NEEDED,
        });
        expect(access.resolvePatientForActor).toHaveBeenCalledWith(actor, 'p2', caregiver_permission_enum_1.CaregiverPermission.EDIT_ACTIVITIES);
    });
    it('does not call domain service after unauthorized access', async () => {
        const access = {
            resolvePatientForActor: jest
                .fn()
                .mockRejectedValue(new common_1.ForbiddenException()),
        };
        const plans = { createPlan: jest.fn() };
        const controller = new activityPlan_controller_1.ActivityPlanController(plans, access);
        await expect(controller.create(actor, {
            patient_id: 'p2',
            frequency_type: activity_frequency_type_enum_1.ActivityFrequencyType.AS_NEEDED,
        })).rejects.toThrow(common_1.ForbiddenException);
        expect(plans.createPlan).not.toHaveBeenCalled();
    });
});
