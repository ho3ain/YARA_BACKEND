/**
 * Medication Details & Management support.
 *
 * Additive only:
 *   - patient-entered intake advice and a per-medication critical-reminder
 *     opt-in on PatientMedication;
 *   - explicitly configured weekend days/times on MedicationPlan;
 *   - an enable/disable switch for the existing low-stock reminder;
 *   - an append-only inventory event ledger with a partial unique index for
 *     offline client_event_id replay safety.
 *
 * Existing rows keep their prior behaviour: advice is null, critical
 * reminders are off, weekend overrides are absent, and low-stock reminders
 * remain enabled where an inventory row already exists.
 */
import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddMedicationManagement1798200000000
  implements MigrationInterface
{
  name = 'AddMedicationManagement1798200000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE medication.patient_medications ADD COLUMN IF NOT EXISTS intake_advice text`,
    );
    await queryRunner.query(
      `ALTER TABLE medication.patient_medications ADD COLUMN IF NOT EXISTS critical_reminder_enabled boolean NOT NULL DEFAULT false`,
    );
    await queryRunner.query(
      `ALTER TABLE medication.medication_plans ADD COLUMN IF NOT EXISTS weekend_days varchar(3)[]`,
    );
    await queryRunner.query(
      `ALTER TABLE medication.medication_plans ADD COLUMN IF NOT EXISTS weekend_time_of_day time without time zone[]`,
    );
    await queryRunner.query(
      `ALTER TABLE medication.medication_inventory ADD COLUMN IF NOT EXISTS refill_reminder_enabled boolean NOT NULL DEFAULT true`,
    );

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS medication.medication_inventory_events (
        event_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        inventory_id uuid NOT NULL
          REFERENCES medication.medication_inventory(inventory_id) ON DELETE CASCADE,
        patient_medication_id uuid NOT NULL
          REFERENCES medication.patient_medications(patient_medication_id) ON DELETE CASCADE,
        client_event_id varchar(128),
        event_type varchar(32) NOT NULL,
        quantity_delta integer NOT NULL,
        resulting_remaining_count integer NOT NULL,
        note varchar(500),
        created_by_user_id uuid,
        created_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "CHK_medication_inventory_events_delta_nonzero"
          CHECK (quantity_delta <> 0),
        CONSTRAINT "CHK_medication_inventory_events_result_nonnegative"
          CHECK (resulting_remaining_count >= 0)
      )
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_medication_inventory_events_patient_medication_created"
        ON medication.medication_inventory_events (patient_medication_id, created_at)
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "UQ_medication_inventory_events_client_event"
        ON medication.medication_inventory_events (inventory_id, client_event_id)
        WHERE client_event_id IS NOT NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP TABLE IF EXISTS medication.medication_inventory_events`,
    );
    await queryRunner.query(
      `ALTER TABLE medication.medication_inventory DROP COLUMN IF EXISTS refill_reminder_enabled`,
    );
    await queryRunner.query(
      `ALTER TABLE medication.medication_plans DROP COLUMN IF EXISTS weekend_time_of_day`,
    );
    await queryRunner.query(
      `ALTER TABLE medication.medication_plans DROP COLUMN IF EXISTS weekend_days`,
    );
    await queryRunner.query(
      `ALTER TABLE medication.patient_medications DROP COLUMN IF EXISTS critical_reminder_enabled`,
    );
    await queryRunner.query(
      `ALTER TABLE medication.patient_medications DROP COLUMN IF EXISTS intake_advice`,
    );
  }
}
