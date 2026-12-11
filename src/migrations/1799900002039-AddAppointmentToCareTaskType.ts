import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Migration 1799900002039: Add 'appointment' value to care_task_type enum.
 * Supports scheduling clinical appointments, lab visits, and doctor check-ups
 * within the Care Tasks module matching the Treatment hub architecture.
 */
export class AddAppointmentToCareTaskType1799900002039
  implements MigrationInterface
{
  name = 'AddAppointmentToCareTaskType1799900002039';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const q = queryRunner;

    await q.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_type WHERE typname = 'care_task_type') THEN
          ALTER TYPE care_task_type ADD VALUE IF NOT EXISTS 'appointment';
        END IF;
      END
      $$;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // PostgreSQL does not support removing values from an ENUM type directly
  }
}
