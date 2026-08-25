"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.UserRole = void 0;
exports.normalizeUserRole = normalizeUserRole;
var UserRole;
(function (UserRole) {
    UserRole["ADMIN"] = "admin";
    UserRole["CAREGIVER"] = "caregiver";
    UserRole["DOCTOR"] = "doctor";
    UserRole["PATIENT"] = "patient";
    UserRole["PHARMACIST"] = "pharmacist";
    UserRole["SUPPORT"] = "support";
})(UserRole || (exports.UserRole = UserRole = {}));
/** Accept legacy casing at system boundaries and return one runtime contract. */
function normalizeUserRole(value) {
    if (typeof value !== 'string')
        return null;
    const normalized = value.trim().toLowerCase();
    return Object.values(UserRole).includes(normalized)
        ? normalized
        : null;
}
