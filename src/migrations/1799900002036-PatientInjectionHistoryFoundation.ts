import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Migration 1799900002036: Authoritative Patient-Level Injection History Foundation.
 * Creates `medication.patient_injection_logs` table to store injection events persistently
 * on the backend, shared across all injectable medications for a given patient.
 */
export class PatientInjectionHistoryFoundation1799900002036
  implements MigrationInterface
{
  name = 'PatientInjectionHistoryFoundation1799900002036';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const q = queryRunner;

    await q.query(`
      CREATE TABLE IF NOT EXISTS medication.patient_injection_logs (
        id uuid PRIMARY KEY DEFAULT public.uuid_generate_v4(),
        patient_id uuid NOT NULL REFERENCES user_profiles.patients(patient_id) ON DELETE CASCADE,
        patient_medication_id uuid NOT NULL REFERENCES medication.patient_medications(patient_medication_id) ON DELETE CASCADE,
        intake_log_id uuid REFERENCES medication.medication_intake_logs(log_id) ON DELETE SET NULL,
        occurrence_id varchar(100),
        injection_site varchar(80) NOT NULL,
        injected_at timestamptz NOT NULL,
        is_voided boolean NOT NULL DEFAULT false,
        voided_at timestamptz,
        created_by_user_id uuid REFERENCES auth.users(user_id) ON DELETE SET NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      );
    `);

    await q.query(`
      CREATE INDEX IF NOT EXISTS ix_patient_injection_logs_patient
      ON medication.patient_injection_logs (patient_id);
    `);

    await q.query(`
      CREATE INDEX IF NOT EXISTS ix_patient_injection_logs_patient_medication
      ON medication.patient_injection_logs (patient_medication_id);
    `);

    await q.query(`
      CREATE INDEX IF NOT EXISTS ix_patient_injection_logs_intake_log
      ON medication.patient_injection_logs (intake_log_id);
    `);

    await q.query(`
      CREATE INDEX IF NOT EXISTS ix_patient_injection_logs_injected_at
      ON medication.patient_injection_logs (injected_at DESC);
    `);

    await q.query(`
      CREATE INDEX IF NOT EXISTS ix_patient_injection_logs_active_history
      ON medication.patient_injection_logs (patient_id, injected_at DESC)
      WHERE is_voided = false;
    `);

    // Grant schema permissions if yara_runtime role exists
    await q.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'yara_runtime') THEN
          GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE medication.patient_injection_logs TO yara_runtime;
        END IF;
      END
      $$;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const q = queryRunner;
    await q.query(`DROP TABLE IF EXISTS medication.patient_injection_logs CASCADE;`);
  }
}
