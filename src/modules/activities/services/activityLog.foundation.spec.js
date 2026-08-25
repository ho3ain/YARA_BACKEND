"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const common_1 = require("@nestjs/common");
const user_role_enum_1 = require("../../auth/enums/user-role.enum");
const activityLog_service_1 = require("./activityLog.service");
const activitySubject_service_1 = require("./activitySubject.service");
const actor = { sub: 'u1', user_id: 'u1', role: user_role_enum_1.UserRole.PATIENT };
describe('ActivityLogService consistency', () => {
    it('rejects a Log whose Plan belongs to another Patient', async () => {
        const service = new activityLog_service_1.ActivityLogService({}, {
            findOne: jest
                .fn()
                .mockResolvedValue({ id: 'a1', patient_id: 'other', active: true }),
        }, {}, {}, new activitySubject_service_1.ActivitySubjectService());
        await expect(service.logActivity(actor, { patient_id: 'p1' }, {
            activity_plan_id: 'a1',
            patient_id: 'p1',
        })).rejects.toThrow(common_1.BadRequestException);
    });
});
