/**
 * Make the occurrence (reminder_id, due_at) unique index PARTIAL.
 *
 * The full unique index blocked re-generation of an occurrence slot
 * once a row had been CANCELLED by a schedule resync (cancelFuture
 * sets DUE -> CANCELLED, then generateRange's INSERT ... OR IGNORE
 * silently skipped the same due_at, permanently killing the schedule).
 *
 * With WHERE status <> 'cancelled' cancelled rows stop blocking the
 * slot while all lifecycle rows (due/completed/skipped/missed) keep
 * the duplicate-prevention guarantee.
 *
 * NOTE: if the dev database already contains CANCELLED rows sharing
 * (reminder_id, due_at) with a live row, the index build would fail;
 * we defensively remove such stale cancelled duplicates first.
 */
import { MigrationInterface, QueryRunner } from 'typeorm';

export class PartialOccurrenceUniqueIndex1788000000001
  implements MigrationInterface
{
  name = 'PartialOccurrenceUniqueIndex1788000000001';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DELETE FROM reminder.reminder_occurrences c
      WHERE c.status = 'cancelled'
        AND EXISTS (
          SELECT 1
          FROM reminder.reminder_occurrences l
          WHERE l.reminder_id = c.reminder_id
            AND l.due_at = c.due_at
            AND l.status <> 'cancelled'
        )
    `);

    await queryRunner.query(
      `DROP INDEX IF EXISTS reminder.uq_reminder_occurrence_due`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX uq_reminder_occurrence_due
       ON reminder.reminder_occurrences (reminder_id, due_at)
       WHERE status <> 'cancelled'`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX IF EXISTS reminder.uq_reminder_occurrence_due`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX uq_reminder_occurrence_due
       ON reminder.reminder_occurrences (reminder_id, due_at)`,
    );
  }
}
