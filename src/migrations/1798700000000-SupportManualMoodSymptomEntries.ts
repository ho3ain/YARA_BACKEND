import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Supports the Mood & Symptoms entry contract:
 *   - a log may be manual (`plan_id IS NULL`) instead of reminder-owned;
 *   - a patient may save multiple logs on the same local day;
 *   - selecting a symptom does not require inventing a severity
 *     (`severity IS NULL` means “not recorded”, never zero).
 *
 * The up migration only relaxes constraints and preserves every existing
 * row/value. The down migration restores the former constraints and will
 * intentionally fail while manual/no-severity/multiple-per-day rows exist;
 * those health records must be reviewed explicitly rather than deleted or
 * backfilled with fabricated plan/severity values during rollback.
 */
export class SupportManualMoodSymptomEntries1798700000000
  implements MigrationInterface
{
  name = 'SupportManualMoodSymptomEntries1798700000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "symptom"."symptom_logs"
      ALTER COLUMN "plan_id" DROP NOT NULL
    `);
    await queryRunner.query(`
      ALTER TABLE "symptom"."symptom_logs"
      DROP CONSTRAINT IF EXISTS "UQ_symptom_log_patient_plan_day"
    `);
    await queryRunner.query(`
      ALTER TABLE "symptom"."symptom_log_items"
      ALTER COLUMN "severity" DROP NOT NULL
    `);
    await queryRunner.query(`
      ALTER TABLE "symptom"."symptom_log_items"
      DROP CONSTRAINT IF EXISTS "CHK_symptom_log_item_severity_range"
    `);
    await queryRunner.query(`
      ALTER TABLE "symptom"."symptom_log_items"
      ADD CONSTRAINT "CHK_symptom_log_item_severity_range"
      CHECK ("severity" IS NULL OR ("severity" >= 0 AND "severity" <= 10))
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "symptom"."symptom_log_items"
      DROP CONSTRAINT IF EXISTS "CHK_symptom_log_item_severity_range"
    `);
    await queryRunner.query(`
      ALTER TABLE "symptom"."symptom_log_items"
      ADD CONSTRAINT "CHK_symptom_log_item_severity_range"
      CHECK (("severity" >= 0) AND ("severity" <= 10))
    `);
    await queryRunner.query(`
      ALTER TABLE "symptom"."symptom_log_items"
      ALTER COLUMN "severity" SET NOT NULL
    `);
    await queryRunner.query(`
      ALTER TABLE "symptom"."symptom_logs"
      ADD CONSTRAINT "UQ_symptom_log_patient_plan_day"
      UNIQUE ("patient_id", "plan_id", "log_day")
    `);
    await queryRunner.query(`
      ALTER TABLE "symptom"."symptom_logs"
      ALTER COLUMN "plan_id" SET NOT NULL
    `);
  }
}
