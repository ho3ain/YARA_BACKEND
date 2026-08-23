import { MedicationIntakeStatus } from '../../medication/utils/medicationIntakeStatus.enum';
import { AdherenceStatus } from '../enums/adherence-status.enum';

/** Existing product rule preserved from the original adherence implementation. */
export const ADHERENCE_LATE_THRESHOLD_MINUTES = 30;

export interface AdherenceRebuildInputs {
  patientMedicationId: string;
  medicationPlanId: string;
  expectedAt: Date;
  intakeStatus?: MedicationIntakeStatus | null;
  takenAt?: Date | null;
}

export function classifyTakenAdherence(
  expectedAt: Date,
  takenAt: Date,
): AdherenceStatus.TAKEN | AdherenceStatus.LATE {
  const differenceMinutes =
    Math.abs(takenAt.getTime() - expectedAt.getTime()) / 60_000;
  return differenceMinutes <= ADHERENCE_LATE_THRESHOLD_MINUTES
    ? AdherenceStatus.TAKEN
    : AdherenceStatus.LATE;
}

export function projectIntakeStatus(input: AdherenceRebuildInputs) {
  switch (input.intakeStatus) {
    case MedicationIntakeStatus.TAKEN:
      if (!input.takenAt) return AdherenceStatus.TAKEN;
      return classifyTakenAdherence(input.expectedAt, input.takenAt);
    case MedicationIntakeStatus.MISSED:
      return AdherenceStatus.MISSED;
    case MedicationIntakeStatus.SKIPPED:
      return AdherenceStatus.SKIPPED;
    default:
      return AdherenceStatus.PENDING;
  }
}
