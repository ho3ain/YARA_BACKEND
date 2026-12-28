import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Migration 1799900002049: Add multi-factor subject, booker, payer isolation and display fields to booking.bookings.
 */
export class AddBookingSubjectAndPayerIsolation1799900002049
  implements MigrationInterface
{
  name = 'AddBookingSubjectAndPayerIsolation1799900002049';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const q = queryRunner;
    await q.query(`
      ALTER TABLE booking.bookings
        ADD COLUMN IF NOT EXISTS created_by_user_id uuid REFERENCES auth.users(user_id) ON DELETE SET NULL,
        ADD COLUMN IF NOT EXISTS payer_user_id uuid REFERENCES auth.users(user_id) ON DELETE SET NULL,
        ADD COLUMN IF NOT EXISTS subject_mode varchar(24) NOT NULL DEFAULT 'self',
        ADD COLUMN IF NOT EXISTS care_circle_connection_id uuid,
        ADD COLUMN IF NOT EXISTS new_patient_details jsonb,
        ADD COLUMN IF NOT EXISTS subject_display_name varchar(160);

      CREATE INDEX IF NOT EXISTS ix_bookings_created_by ON booking.bookings (created_by_user_id, status);
      CREATE INDEX IF NOT EXISTS ix_bookings_payer ON booking.bookings (payer_user_id, status);
      CREATE INDEX IF NOT EXISTS ix_bookings_slot_provider ON booking.bookings (slot_id, provider_user_id, status);
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const q = queryRunner;
    await q.query(`
      DROP INDEX IF EXISTS booking.ix_bookings_slot_provider;
      DROP INDEX IF EXISTS booking.ix_bookings_payer;
      DROP INDEX IF EXISTS booking.ix_bookings_created_by;
      ALTER TABLE booking.bookings
        DROP COLUMN IF EXISTS subject_display_name,
        DROP COLUMN IF EXISTS new_patient_details,
        DROP COLUMN IF EXISTS care_circle_connection_id,
        DROP COLUMN IF EXISTS subject_mode,
        DROP COLUMN IF EXISTS payer_user_id,
        DROP COLUMN IF EXISTS created_by_user_id;
    `);
  }
}
