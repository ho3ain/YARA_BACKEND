"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const user_role_enum_1 = require("./user-role.enum");
describe('normalizeUserRole', () => {
    it.each([
        ['patient', user_role_enum_1.UserRole.PATIENT],
        ['PATIENT', user_role_enum_1.UserRole.PATIENT],
        [' caregiver ', user_role_enum_1.UserRole.CAREGIVER],
        ['PHARMACIST', user_role_enum_1.UserRole.PHARMACIST],
        ['admin', user_role_enum_1.UserRole.ADMIN],
    ])('normalizes %s to the canonical role', (input, expected) => {
        expect((0, user_role_enum_1.normalizeUserRole)(input)).toBe(expected);
    });
    it.each([undefined, null, '', 'unknown', 123])('rejects invalid role %p', (input) => {
        expect((0, user_role_enum_1.normalizeUserRole)(input)).toBeNull();
    });
});
