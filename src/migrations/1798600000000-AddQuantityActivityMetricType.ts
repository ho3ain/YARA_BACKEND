import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Adds the system activity catalog's measured-quantity metric.
 *
 * PostgreSQL enum values cannot be removed with ALTER TYPE, so the down
 * migration rebuilds the baseline enum. It intentionally fails while any
 * activity template still uses `quantity`; those rows must be remapped or
 * removed by an operator before a rollback can be performed safely.
 */
export class AddQuantityActivityMetricType1798600000000 implements MigrationInterface {
  name = 'AddQuantityActivityMetricType1798600000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TYPE "activity"."activity_templates_metric_type_enum"
       ADD VALUE IF NOT EXISTS 'quantity' AFTER 'numeric'`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TYPE "activity"."activity_templates_metric_type_enum"
       RENAME TO "activity_templates_metric_type_enum_old"`,
    );
    await queryRunner.query(
      `CREATE TYPE "activity"."activity_templates_metric_type_enum" AS ENUM (
        'completion',
        'duration',
        'count',
        'volume',
        'distance',
        'steps',
        'numeric'
      )`,
    );
    await queryRunner.query(
      `ALTER TABLE "activity"."activity_templates"
       ALTER COLUMN "metric_type" TYPE "activity"."activity_templates_metric_type_enum"
       USING "metric_type"::text::"activity"."activity_templates_metric_type_enum"`,
    );
    await queryRunner.query(
      `DROP TYPE "activity"."activity_templates_metric_type_enum_old"`,
    );
  }
}
