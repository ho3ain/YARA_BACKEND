"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.V1_ENABLED_CONNECTION_TYPES = exports.ConnectionTargetType = exports.ConnectionType = void 0;
/**
 * Connection Type Enum — Generic.
 *
 * V1: Only CAREGIVER is exposed in the UI.
 * V1.1+: DOCTOR, PHARMACY, FAMILY_MEMBER, CLINIC, TREATMENT_TEAM will be added.
 *
 * Architecture is GENERIC. New types can be added without redesigning the
 * Connection system — they map to ConnectionRequest.connection_type and
 * Connection.connection_type.
 */
var ConnectionType;
(function (ConnectionType) {
    ConnectionType["CAREGIVER"] = "caregiver";
    ConnectionType["DOCTOR"] = "doctor";
    ConnectionType["PHARMACY"] = "pharmacy";
    ConnectionType["FAMILY_MEMBER"] = "family_member";
    ConnectionType["CLINIC"] = "clinic";
    ConnectionType["TREATMENT_TEAM"] = "treatment_team";
})(ConnectionType || (exports.ConnectionType = ConnectionType = {}));
/**
 * Connection Target Type — who is the target of this connection.
 *
 * For V1, all Caregiver connections target a Patient.
 * Future: Doctor → Patient, Pharmacy → Patient, etc.
 */
var ConnectionTargetType;
(function (ConnectionTargetType) {
    ConnectionTargetType["PATIENT"] = "patient";
    // V1.1+
    // DOCTOR = 'doctor',
    // PHARMACY = 'pharmacy',
})(ConnectionTargetType || (exports.ConnectionTargetType = ConnectionTargetType = {}));
/**
 * Canonical list of connection types exposed in the UI (V1).
 * Only this list is selectable by the requester.
 */
exports.V1_ENABLED_CONNECTION_TYPES = [
    ConnectionType.CAREGIVER,
];
