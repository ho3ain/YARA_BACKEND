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
export enum ConnectionType {
  CAREGIVER = 'caregiver',
  DOCTOR = 'doctor',
  PHARMACY = 'pharmacy',
  FAMILY_MEMBER = 'family_member',
  CLINIC = 'clinic',
  TREATMENT_TEAM = 'treatment_team',
}

/**
 * Connection Target Type — who is the target of this connection.
 *
 * For V1, all Caregiver connections target a Patient.
 * Future: Doctor → Patient, Pharmacy → Patient, etc.
 */
export enum ConnectionTargetType {
  PATIENT = 'patient',
  // V1.1+
  // DOCTOR = 'doctor',
  // PHARMACY = 'pharmacy',
}

/**
 * Canonical list of connection types exposed in the UI (V1).
 * Only this list is selectable by the requester.
 */
export const V1_ENABLED_CONNECTION_TYPES: ConnectionType[] = [
  ConnectionType.CAREGIVER,
  ConnectionType.DOCTOR,
];
