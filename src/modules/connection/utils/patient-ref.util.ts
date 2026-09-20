/**
 * The ONE derivation of the opaque patient reference shown to pharmacy staff
 * (Pharmacy Phase-1 Connection Architecture).
 *
 * The reference is the last 8 hex characters of the patient's person UUID
 * (`connections.target_person_id`): deterministic, stable per patient, and
 * free of identity data — no name, no national id, no contact info ever
 * travels through it. Every pharmacy surface that displays a patient
 * reference (connections list, dashboard refill center, prescription list,
 * refill queue) MUST use this function so the same patient always maps to
 * the same ref across screens.
 */
export function derivePatientRef(personUuid: string): string {
  return personUuid.replace(/-/g, '').slice(-8);
}
