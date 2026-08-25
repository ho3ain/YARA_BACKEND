"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const common_1 = require("@nestjs/common");
const roles_guard_1 = require("./roles.guard");
function contextWith(user) {
    return {
        switchToHttp: () => ({ getRequest: () => ({ user }) }),
        getHandler: () => function handler() { },
        getClass: () => class Controller {
        },
    };
}
describe('RolesGuard', () => {
    it('accepts legacy role casing and compares canonically', () => {
        const reflector = {
            getAllAndOverride: jest.fn().mockReturnValue(['PATIENT']),
        };
        const guard = new roles_guard_1.RolesGuard(reflector);
        expect(guard.canActivate(contextWith({ sub: 'u1', user_id: 'u1', role: 'patient' }))).toBe(true);
    });
    it('rejects an invalid authenticated role', () => {
        const reflector = {
            getAllAndOverride: jest.fn().mockReturnValue(['patient']),
        };
        const guard = new roles_guard_1.RolesGuard(reflector);
        expect(() => guard.canActivate(contextWith({ sub: 'u1', user_id: 'u1', role: 'invalid' }))).toThrow(common_1.ForbiddenException);
    });
    it('rejects a canonical role that is not allowed', () => {
        const reflector = {
            getAllAndOverride: jest.fn().mockReturnValue(['pharmacist']),
        };
        const guard = new roles_guard_1.RolesGuard(reflector);
        expect(() => guard.canActivate(contextWith({ sub: 'u1', user_id: 'u1', role: 'patient' }))).toThrow(common_1.ForbiddenException);
    });
});
