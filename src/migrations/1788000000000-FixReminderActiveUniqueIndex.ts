/**
 * Fix the "one active reminder per entity" unique guard.
 *
 * The partial unique index UQ_reminder_active_entity was created (via
 * synchronize from entity metadata) with the predicate
 *   WHERE "status" = 'ACTIVE'
 * but the Reminder.status column stores lowercase values ('active'),
 * so the predicate never matched any row and the constraint was
 * silently inactive — leaving a read-then-write race window for
 * duplicate active reminders per (entity_type, entity_id).
 *
 * This migration:
 *   1. Cancels redundant duplicate ACTIVE rows (keeps the newest per
 *      entity; cancelled rows can be recreated later, so this is
 *      non-destructive for lifecycle data).
 *   2. Rebuilds the index with the correct lowercase predicate.
 */
import { MigrationInterface, QueryRunner } from 'typeorm';

export class FixReminderActiveUniqueIndex1788000000000
  implements MigrationInterface
{
  name = 'FixReminderActiveUniqueIndex1788000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      WITH ranked AS (
        SELECT
          reminder_id,
          ROW_NUMBER() OVER (
            PARTITION BY entity_type, entity_id
            ORDER BY created_at DESC, reminder_id
          ) AS rn
        FROM reminder.reminder
        WHERE status = 'active'
      )
      UPDATE reminder.reminder r
      SET status = 'cancelled',
          is_active = false,
          next_trigger_at = NULL,
          updated_at = NOW()
      FROM ranked
      WHERE r.reminder_id = ranked.reminder_id
        AND ranked.rn > 1
    `);

    await queryRunner.query(
      `DROP INDEX IF EXISTS reminder.uq_reminder_active_entity`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX uq_reminder_active_entity
       ON reminder.reminder (entity_type, entity_id)
       WHERE status = 'active'`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX IF EXISTS reminder.uq_reminder_active_entity`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX uq_reminder_active_entity
       ON reminder.reminder (entity_type, entity_id)
       WHERE status = 'ACTIVE'`,
    );
  }
}
