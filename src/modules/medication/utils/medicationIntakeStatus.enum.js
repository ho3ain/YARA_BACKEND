"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.MedicationIntakeStatus = void 0;
exports.normalizeMedicationIntakeStatus = normalizeMedicationIntakeStatus;
/**
 * Operational action values persisted by the legacy Intake table.
 * Adherence/Progress must consume canonical `AdherenceStatus` projections.
 */
var MedicationIntakeStatus;
(function (MedicationIntakeStatus) {
    MedicationIntakeStatus["TAKEN"] = "TAKEN";
    MedicationIntakeStatus["MISSED"] = "MISSED";
    MedicationIntakeStatus["SKIPPED"] = "SKIPPED";
})(MedicationIntakeStatus || (exports.MedicationIntakeStatus = MedicationIntakeStatus = {}));
function normalizeMedicationIntakeStatus(value) {
    if (typeof value !== 'string')
        return null;
    const normalized = value.trim().toUpperCase();
    return Object.values(MedicationIntakeStatus).includes(normalized)
        ? normalized
        : null;
}
