import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Align the persisted booking status constraint with the lifecycle already
 * implemented by BookingService.  Existing rows are valid under the old
 * constraint, so validation is safe for the expanded forward constraint.
 */
export class BookingPaymentLifecycleRecovery1799900002050
  implements MigrationInterface
{
  name = 'BookingPaymentLifecycleRecovery1799900002050';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE booking.bookings DROP CONSTRAINT IF EXISTS chk_bookings_status`,
    );
    await queryRunner.query(
      `ALTER TABLE booking.bookings
       ADD CONSTRAINT chk_bookings_status CHECK (status IN
         ('HELD','PENDING_CONFIRMATION','CONFIRMED','IN_PROGRESS','COMPLETED',
          'CANCELLED','EXPIRED','RESCHEDULED','REJECTED','NO_SHOW')) NOT VALID`,
    );
    await queryRunner.query(
      `ALTER TABLE booking.bookings VALIDATE CONSTRAINT chk_bookings_status`,
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE booking.bookings DROP CONSTRAINT IF EXISTS chk_bookings_status`,
    );
    // Do not delete or rewrite rows that use the newer lifecycle states.
    // NOT VALID preserves those rows while restoring the old insert/update
    // constraint for subsequent writes.
    await queryRunner.query(
      `ALTER TABLE booking.bookings
       ADD CONSTRAINT chk_bookings_status CHECK (status IN
         ('HELD','CONFIRMED','IN_PROGRESS','COMPLETED','CANCELLED','EXPIRED','RESCHEDULED')) NOT VALID`,
    );
  }
}
