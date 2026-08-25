"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.CaregiverPermission = void 0;
exports.normalizeCaregiverPermission = normalizeCaregiverPermission;
exports.normalizeCaregiverPermissionInput = normalizeCaregiverPermissionInput;
var CaregiverPermission;
(function (CaregiverPermission) {
    CaregiverPermission["VIEW_PROFILE"] = "view_profile";
    CaregiverPermission["EDIT_PROFILE"] = "edit_profile";
    CaregiverPermission["VIEW_MEDICATIONS"] = "view_medications";
    CaregiverPermission["EDIT_MEDICATIONS"] = "edit_medications";
    CaregiverPermission["VIEW_MEASUREMENTS"] = "view_measurements";
    CaregiverPermission["EDIT_MEASUREMENTS"] = "edit_measurements";
    CaregiverPermission["VIEW_ACTIVITIES"] = "view_activities";
    CaregiverPermission["EDIT_ACTIVITIES"] = "edit_activities";
    CaregiverPermission["VIEW_SYMPTOMS"] = "view_symptoms";
    CaregiverPermission["EDIT_SYMPTOMS"] = "edit_symptoms";
    CaregiverPermission["VIEW_ROUTINES"] = "view_routines";
    CaregiverPermission["EDIT_ROUTINES"] = "edit_routines";
    CaregiverPermission["MANAGE_REMINDERS"] = "manage_reminders";
    CaregiverPermission["MANAGE_CAREGIVERS"] = "manage_caregivers";
})(CaregiverPermission || (exports.CaregiverPermission = CaregiverPermission = {}));
/** Normalize legacy casing without accepting unknown permission names. */
function normalizeCaregiverPermission(value) {
    if (typeof value !== 'string')
        return null;
    const normalized = value.trim().toLowerCase();
    return Object.values(CaregiverPermission).includes(normalized)
        ? normalized
        : null;
}
function normalizeCaregiverPermissionInput(value) {
    if (!Array.isArray(value))
        return value;
    const permissions = value;
    return permissions.map((permission) => {
        return normalizeCaregiverPermission(permission) ?? permission;
    });
}
