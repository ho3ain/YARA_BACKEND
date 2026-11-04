import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * G-02 — Add actor attribution to MedicationIntakeLog.
 *
 * Adds `recorded_by_user_id` so the system can distinguish whether a
 * medication intake entry was self-logged by the Patient or recorded by
 * a Caregiver acting on the Patient's behalf.
 *
 * - `recorded_by_user_id`: FK → auth.users(user_id), nullable (backfill for
 *   legacy rows where the actor is unknown).
 * - Index on `recorded_by_user_id` for caregiver-scoped queries.
 *
 * Additive, backward-compatible: no existing column is dropped or renamed.
 * Legacy rows keep NULL until backfilled by a separate data migration.
 */
export class AddRecordedByToMedicationIntakeLog1799200000000
  implements MigrationInterface
{
  name = 'AddRecordedByToMedicationIntakeLog1799200000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "medication"."medication_intake_logs"
        ADD COLUMN IF NOT EXISTS "recorded_by_user_id" uuid
    `);

    await queryRunner.query(`
      ALTER TABLE "medication"."medication_intake_logs"
        ADD CONSTRAINT "FK_medication_intake_logs_recorded_by_user_id"
        FOREIGN KEY ("recorded_by_user_id")
        REFERENCES "auth"."users"("user_id")
        ON DELETE SET NULL
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IX_medication_intake_logs_recorded_by"
        ON "medication"."medication_intake_logs" ("recorded_by_user_id")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP INDEX IF EXISTS "IX_medication_intake_logs_recorded_by"
    `);
    await queryRunner.query(`
      ALTER TABLE "medication"."medication_intake_logs"
        DROP CONSTRAINT IF EXISTS "FK_medication_intake_logs_recorded_by_user_id"
    `);
    await queryRunner.query(`
      ALTER TABLE "medication"."medication_intake_logs"
        DROP COLUMN IF EXISTS "recorded_by_user_id"
    `);
  }
}
