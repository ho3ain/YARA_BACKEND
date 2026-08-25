"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.ADHERENCE_LATE_THRESHOLD_MINUTES = void 0;
exports.classifyTakenAdherence = classifyTakenAdherence;
exports.projectIntakeStatus = projectIntakeStatus;
const medicationIntakeStatus_enum_1 = require("../../medication/utils/medicationIntakeStatus.enum");
const adherence_status_enum_1 = require("../enums/adherence-status.enum");
/** Existing product rule preserved from the original adherence implementation. */
exports.ADHERENCE_LATE_THRESHOLD_MINUTES = 30;
function classifyTakenAdherence(expectedAt, takenAt) {
    const differenceMinutes = Math.abs(takenAt.getTime() - expectedAt.getTime()) / 60000;
    return differenceMinutes <= exports.ADHERENCE_LATE_THRESHOLD_MINUTES
        ? adherence_status_enum_1.AdherenceStatus.TAKEN
        : adherence_status_enum_1.AdherenceStatus.LATE;
}
function projectIntakeStatus(input) {
    switch (input.intakeStatus) {
        case medicationIntakeStatus_enum_1.MedicationIntakeStatus.TAKEN:
            if (!input.takenAt)
                return adherence_status_enum_1.AdherenceStatus.TAKEN;
            return classifyTakenAdherence(input.expectedAt, input.takenAt);
        case medicationIntakeStatus_enum_1.MedicationIntakeStatus.MISSED:
            return adherence_status_enum_1.AdherenceStatus.MISSED;
        case medicationIntakeStatus_enum_1.MedicationIntakeStatus.SKIPPED:
            return adherence_status_enum_1.AdherenceStatus.SKIPPED;
        default:
            return adherence_status_enum_1.AdherenceStatus.PENDING;
    }
}
