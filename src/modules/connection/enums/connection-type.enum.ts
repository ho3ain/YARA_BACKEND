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
 * Canonical list of connection types exposed in the UI.
 * CAREGIVER + DOCTOR: V1. PHARMACY: enabled by the Pharmacy Phase-1
 * connection architecture — the SAME request/code/QR/accept machinery
 * (no parallel system), scoped to the accepting pharmacist's pharmacy
 * membership at accept time (see ConnectionRequestController.accept).
 */
export const V1_ENABLED_CONNECTION_TYPES: ConnectionType[] = [
  ConnectionType.CAREGIVER,
  ConnectionType.DOCTOR,
  ConnectionType.PHARMACY,
];

/**
 * PHARMACY connection permission vocabulary — deliberately tiny and tied to
 * capabilities the pharmacy workspace ALREADY has (view prescriptions, work
 * the refill queue). Server-enforced on create (like the DOCTOR read-only
 * block); a request asking for anything else is 403. No permission here
 * grants identity data: the pharmacy-side API never returns patient PII.
 */
export const PHARMACY_CONNECTION_PERMISSIONS: readonly string[] = [
  'view_prescriptions',
  'manage_refills',
];
