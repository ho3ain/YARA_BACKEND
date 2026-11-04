import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Measurement RLS is defence in depth, not a replacement for the HTTP guards.
 * V3 deliberately fails closed when the actor, live Connection, permission or
 * current per-relationship consent is absent. Historical migrations must not
 * silently grant access through the legacy PatientCaregiver projection.
 *
 * This migration fixes policy version v1.1. A policy-version change needs a
 * subsequent migration; stale policies fail closed rather than grant access.
 */
const currentActor = `NULLIF(current_setting('app.user_id', true), '')::uuid`;
const viewGrants = `'view_measurements','log_measurements','manage_measurement_plan','edit_measurements'`;
const logGrants = `'log_measurements','manage_measurement_plan','edit_measurements'`;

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

const patientOwnsRecord = `EXISTS (
  SELECT 1 FROM user_profiles.patients patient
  WHERE patient.patient_id = records.patient_id AND patient.user_id = ${currentActor}
)`;
const patientOwnsComponent = `EXISTS (
  SELECT 1 FROM measurement.records record
  JOIN user_profiles.patients patient ON patient.patient_id = record.patient_id
  WHERE record.id = record_components.measurement_record_id AND patient.user_id = ${currentActor}
)`;
const caregiverCreatesComponent = `EXISTS (
  SELECT 1 FROM measurement.records record
  WHERE record.id = record_components.measurement_record_id
    AND record.recorded_by_user_id = ${currentActor}
    AND ${caregiverCan('record.patient_id', logGrants)}
)`;

/** Shared with the startup policy verifier/initializer; SQL is fixed for this revision. */
export const MEASUREMENT_RLS_V3_SQL = `
  ALTER TABLE measurement.records ENABLE ROW LEVEL SECURITY;
  ALTER TABLE measurement.record_components ENABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS measurement_owner_policy ON measurement.records;
  DROP POLICY IF EXISTS caregiver_access_policy ON measurement.records;
  DROP POLICY IF EXISTS measurement_patient_all_v2 ON measurement.records;
  DROP POLICY IF EXISTS measurement_caregiver_read_v2 ON measurement.records;
  DROP POLICY IF EXISTS measurement_caregiver_write_v2 ON measurement.records;
  DROP POLICY IF EXISTS measurement_patient_all_v3 ON measurement.records;
  DROP POLICY IF EXISTS measurement_caregiver_read_v3 ON measurement.records;
  DROP POLICY IF EXISTS measurement_caregiver_insert_v3 ON measurement.records;
  DROP POLICY IF EXISTS measurement_component_read_v2 ON measurement.record_components;
  DROP POLICY IF EXISTS measurement_component_write_v2 ON measurement.record_components;
  DROP POLICY IF EXISTS measurement_component_read_v3 ON measurement.record_components;
  DROP POLICY IF EXISTS measurement_component_patient_write_v3 ON measurement.record_components;
  DROP POLICY IF EXISTS measurement_component_caregiver_insert_v3 ON measurement.record_components;
  CREATE POLICY measurement_patient_all_v3 ON measurement.records FOR ALL
    USING (${patientOwnsRecord}) WITH CHECK (${patientOwnsRecord});
  CREATE POLICY measurement_caregiver_read_v3 ON measurement.records FOR SELECT
    USING (${caregiverCan('records.patient_id', viewGrants)});
  CREATE POLICY measurement_caregiver_insert_v3 ON measurement.records FOR INSERT
    WITH CHECK (recorded_by_user_id = ${currentActor} AND ${caregiverCan('records.patient_id', logGrants)});
  CREATE POLICY measurement_component_read_v3 ON measurement.record_components FOR SELECT
    USING (EXISTS (SELECT 1 FROM measurement.records record
      WHERE record.id = record_components.measurement_record_id));
  CREATE POLICY measurement_component_patient_write_v3 ON measurement.record_components FOR ALL
    USING (${patientOwnsComponent}) WITH CHECK (${patientOwnsComponent});
  CREATE POLICY measurement_component_caregiver_insert_v3 ON measurement.record_components FOR INSERT
    WITH CHECK (${caregiverCreatesComponent});
`;

export class CanonicalMeasurementRls1799400000000 implements MigrationInterface {
  name = 'CanonicalMeasurementRls1799400000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(MEASUREMENT_RLS_V3_SQL);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    // Never restore the insecure legacy projection policy. Leaving RLS enabled
    // and removing caregiver grants is a deliberate, fail-closed rollback.
    await queryRunner.query(`
      DROP POLICY IF EXISTS measurement_caregiver_read_v3 ON measurement.records;
      DROP POLICY IF EXISTS measurement_caregiver_insert_v3 ON measurement.records;
      DROP POLICY IF EXISTS measurement_component_caregiver_insert_v3 ON measurement.record_components;
    `);
  }
}
