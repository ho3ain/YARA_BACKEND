import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Adds the first local day on which measurement and activity reminders may
 * be generated.
 *
 * Pre-existing plans keep start_date NULL, preserving their existing
 * creation-anchored behaviour. New plans that supply start_date pass that
 * date to ReminderCore as schedule start_at, so no occurrence can be
 * generated before the selected local day.
 */
export class AddStartDateToMeasurementAndActivityPlans1798500000000 implements MigrationInterface {
  name = 'AddStartDateToMeasurementAndActivityPlans1798500000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // The entities are schema-qualified (`measurement.plans` and
    // `activity.activity_plans`); unqualified names resolve through the
    // connection search_path (public) and do not exist there.
    await queryRunner.query(`
      ALTER TABLE "measurement"."plans"
      ADD COLUMN IF NOT EXISTS "start_date" date
    `);
    await queryRunner.query(`
      ALTER TABLE "activity"."activity_plans"
      ADD COLUMN IF NOT EXISTS "start_date" date
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "activity"."activity_plans"
      DROP COLUMN IF EXISTS "start_date"
    `);
    await queryRunner.query(`
      ALTER TABLE "measurement"."plans"
      DROP COLUMN IF EXISTS "start_date"
    `);
  }
}
