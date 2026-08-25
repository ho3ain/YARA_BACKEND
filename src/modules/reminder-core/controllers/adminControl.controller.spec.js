"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const constants_1 = require("@nestjs/common/constants");
const roles_decorator_1 = require("../../auth/decorators/roles.decorator");
const user_role_enum_1 = require("../../auth/enums/user-role.enum");
const jwt_access_guard_1 = require("../../auth/guards/jwt-access.guard");
const roles_guard_1 = require("../../auth/guards/roles.guard");
const adminControl_controller_1 = require("./adminControl.controller");
describe('AdminControlController security', () => {
    it('requires canonical Admin role and auth guards', () => {
        expect(Reflect.getMetadata(roles_decorator_1.ROLES_KEY, adminControl_controller_1.AdminControlController)).toEqual([
            user_role_enum_1.UserRole.ADMIN,
        ]);
        expect(Reflect.getMetadata(constants_1.GUARDS_METADATA, adminControl_controller_1.AdminControlController)).toEqual(expect.arrayContaining([jwt_access_guard_1.JwtAccessGuard, roles_guard_1.RolesGuard]));
    });
    it('audits the Admin actor and converts delete to non-destructive cancel', async () => {
        const reminder = { reminder_id: 'r1', patient_id: 'p1' };
        const audit = { log: jest.fn().mockResolvedValue(undefined) };
        const core = { cancelReminder: jest.fn().mockResolvedValue(reminder) };
        const controller = new adminControl_controller_1.AdminControlController({
            findOne: jest.fn().mockResolvedValue(reminder),
        }, core, {}, audit);
        await controller.deleteAsCancel({ sub: 'admin1', user_id: 'admin1', role: user_role_enum_1.UserRole.ADMIN }, 'r1');
        expect(core.cancelReminder).toHaveBeenCalledWith(reminder);
        expect(audit.log).toHaveBeenCalledWith(expect.objectContaining({
            action: 'ADMIN_DELETE_AS_CANCEL',
            userId: 'admin1',
        }));
    });
});
