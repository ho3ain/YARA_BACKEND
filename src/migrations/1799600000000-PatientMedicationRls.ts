import { MigrationInterface, QueryRunner } from 'typeorm';

import { RLS_SERVICE_CONTEXTS } from '../modules/security/services/rls-context.service';

/**
 * Row-level security for `medication.patient_medications`.
 *
 * Why this table first: it is the single most identifying clinical artifact in
 * the product — which medicines a person takes, at what dose, for how long. The
 * measurement tables already carry policies (1799400000000); this extends the
 * same model to the medication record.
 *
 * Policy model (identical subjects to the measurement policies):
 *   1. the patient themself (by `user_profiles.patients.user_id` = actor);
 *   2. a caregiver inside a LIVE Connection, with a CURRENT consent grant **and**
 *      the specific permission, for that relationship;
 *   3. a named system context (`app.rls_service`) for background readers —
 *      SELECT only. A worker has no actor, and impersonating a patient would be
 *      indistinguishable from a user request and abusable for writes.
 *
 * There is deliberately no admin branch: an admin L2 read is a product/security
 * decision (DR-10) and until it is made the admin health surface reports
 * `DENIED_BY_RLS` instead of silently returning "no medications" (see
 * `AdminUserDetailService`).
 *
 * `FORCE ROW LEVEL SECURITY` is used so the policies apply to the table owner
 * too; only a superuser / BYPASSRLS role bypasses them, and the startup verifier
 * refuses to treat such a role as proof of isolation.
 */
const currentActor = `NULLIF(current_setting('app.user_id', true), '')::uuid`;
const currentService = `NULLIF(current_setting('app.rls_service', true), '')`;
const viewGrants = `'view_medications','log_medications','edit_medications','manage_medication_plan'`;
const writeGrants = `'edit_medications','manage_medication_plan'`;

function caregiverCan(patientColumn: string, grants: string): string {
  return `EXISTS (
    SELECT 1 FROM public.connections connection
    JOIN user_profiles.patients patient ON patient.patient_id = connection.target_person_id
    JOIN user_profiles.caregivers caregiver ON caregiver.caregiver_id = connection.acceptor_person_id
      AND caregiver.user_id = connection.acceptor_account_id
    JOIN user_profiles.relationship_consents consent ON consent.relationship_id = connection.id
      AND consent.subject_user_id = patient.user_id
      AND consent.actor_user_id = connection.acceptor_account_id
      AND consent.status = 'granted' AND consent.policy_version = 'v1.1'
    WHERE connection.connection_type = 'caregiver'
      AND connection.requester_person_id = ${patientColumn}
      AND connection.target_person_id = ${patientColumn}
      AND connection.acceptor_account_id = ${currentActor}
      AND connection.status = 'active' AND connection.revoked_at IS NULL
      AND (connection.expires_at IS NULL OR connection.expires_at > now())
      AND EXISTS (SELECT 1 FROM unnest(string_to_array(connection.permissions, ',')) AS grant_value
        WHERE lower(trim(grant_value)) IN (${grants}))
      AND EXISTS (SELECT 1 FROM unnest(consent.permission_snapshot) AS consent_value
        WHERE lower(trim(consent_value)) IN (${grants}))
  )`;
}

const patientOwnsRow = `EXISTS (
  SELECT 1 FROM user_profiles.patients patient
  WHERE patient.patient_id = patient_medications.patient_id AND patient.user_id = ${currentActor}
)`;

const serviceCanRead = `${currentService} IN (${RLS_SERVICE_CONTEXTS.map(
  (name) => `'${name}'`,
).join(',')})`;

/** Shared with the startup verifier; SQL is fixed for this revision. */
export const PATIENT_MEDICATION_RLS_SQL = `
  ALTER TABLE medication.patient_medications ENABLE ROW LEVEL SECURITY;
  ALTER TABLE medication.patient_medications FORCE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS patient_medication_patient_all_v1 ON medication.patient_medications;
  DROP POLICY IF EXISTS patient_medication_caregiver_read_v1 ON medication.patient_medications;
  DROP POLICY IF EXISTS patient_medication_caregiver_write_v1 ON medication.patient_medications;
  DROP POLICY IF EXISTS patient_medication_service_read_v1 ON medication.patient_medications;
  CREATE POLICY patient_medication_patient_all_v1 ON medication.patient_medications FOR ALL
    USING (${patientOwnsRow}) WITH CHECK (${patientOwnsRow});
  CREATE POLICY patient_medication_caregiver_read_v1 ON medication.patient_medications FOR SELECT
    USING (${caregiverCan('patient_medications.patient_id', viewGrants)});
  CREATE POLICY patient_medication_caregiver_write_v1 ON medication.patient_medications FOR ALL
    USING (${caregiverCan('patient_medications.patient_id', writeGrants)})
    WITH CHECK (${caregiverCan('patient_medications.patient_id', writeGrants)});
  CREATE POLICY patient_medication_service_read_v1 ON medication.patient_medications FOR SELECT
    USING (${serviceCanRead});
`;

export class PatientMedicationRls1799600000000 implements MigrationInterface {
  name = 'PatientMedicationRls1799600000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(PATIENT_MEDICATION_RLS_SQL);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    // Fail-closed rollback: drop the caregiver and service policies (which could
    // otherwise survive with a changed table shape), keep row security enabled
    // for the owner-only policy. Never restore an "everyone reads everything"
    // state.
    await queryRunner.query(`
      DROP POLICY IF EXISTS patient_medication_caregiver_read_v1 ON medication.patient_medications;
      DROP POLICY IF EXISTS patient_medication_caregiver_write_v1 ON medication.patient_medications;
      DROP POLICY IF EXISTS patient_medication_service_read_v1 ON medication.patient_medications;
      DROP POLICY IF EXISTS patient_medication_patient_all_v1 ON medication.patient_medications;
    `);
  }
}
