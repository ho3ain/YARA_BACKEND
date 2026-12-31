import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Canonicalize schedule-discount weekdays as PostgreSQL integer arrays.
 *
 * Migration 2046 originally created `days_of_week` as text while the entity
 * and policy writer use an array. Raw SQL therefore returned simple-array
 * strings and the panel could not render the selected weekdays. This migration
 * converts both legacy text/simple-array and existing integer-array values
 * without dropping rules. Invalid persisted values fail the migration rather
 * than being silently broadened to "all days".
 */
export class ScheduleDiscountWeekdayIdentity1799900002052
  implements MigrationInterface
{
  name = 'ScheduleDiscountWeekdayIdentity1799900002052';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DO $migration$
      DECLARE
        column_udt text;
      BEGIN
        IF to_regclass('booking.schedule_discount_rules') IS NULL THEN
          RAISE EXCEPTION 'BOOKING_SCHEDULE_DISCOUNT_RULES_MISSING';
        END IF;

        SELECT c.udt_name INTO column_udt
        FROM information_schema.columns c
        WHERE c.table_schema = 'booking'
          AND c.table_name = 'schedule_discount_rules'
          AND c.column_name = 'days_of_week';

        IF column_udt IS NULL THEN
          ALTER TABLE booking.schedule_discount_rules
            ADD COLUMN days_of_week int[];
        ELSIF column_udt <> '_int4' THEN
          EXECUTE $sql$
            ALTER TABLE booking.schedule_discount_rules
            ALTER COLUMN days_of_week TYPE int[]
            USING CASE
              WHEN days_of_week IS NULL THEN NULL
              WHEN trim(both '{}[]' from days_of_week::text) = '' THEN '{}'::int[]
              ELSE string_to_array(
                regexp_replace(
                  trim(both '{}[]' from days_of_week::text),
                  '\\s+',
                  '',
                  'g'
                ),
                ','
              )::int[]
            END
          $sql$;
        END IF;
      END
      $migration$
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    // Restore the legacy simple-array text representation without deleting
    // any rules. Already-text columns are left untouched.
    await queryRunner.query(`
      DO $migration$
      DECLARE
        column_udt text;
      BEGIN
        SELECT c.udt_name INTO column_udt
        FROM information_schema.columns c
        WHERE c.table_schema = 'booking'
          AND c.table_name = 'schedule_discount_rules'
          AND c.column_name = 'days_of_week';
        IF column_udt = '_int4' THEN
          ALTER TABLE booking.schedule_discount_rules
            ALTER COLUMN days_of_week TYPE text
            USING array_to_string(days_of_week, ',');
        END IF;
      END
      $migration$
    `);
  }
}
