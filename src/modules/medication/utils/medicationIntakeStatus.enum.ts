/**
 * Operational action values persisted by the legacy Intake table.
 * Adherence/Progress must consume canonical `AdherenceStatus` projections.
 */
export enum MedicationIntakeStatus {
  TAKEN = 'TAKEN',
  MISSED = 'MISSED',
  SKIPPED = 'SKIPPED',
}

export function normalizeMedicationIntakeStatus(
  value: unknown,
): MedicationIntakeStatus | null {
  if (typeof value !== 'string') return null;
  const normalized = value.trim().toUpperCase();
  return Object.values(MedicationIntakeStatus).includes(
    normalized as MedicationIntakeStatus,
  )
    ? (normalized as MedicationIntakeStatus)
    : null;
}
