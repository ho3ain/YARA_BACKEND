import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * OPS-044 — NotificationType.SUPPORT.
 *
 * The canonical notification type enum gains SUPPORT. Adding a value to a
 * PG enum CANNOT be undone by DROP VALUE — the documented down() is the
 * Phase-4 convention type rebuild: a replacement enum without SUPPORT is
 * created, the column is re-cast through it, and the old type is dropped
 * and renamed. Any row actually carrying SUPPORT would fail this cast —
 * correct behavior: a rollback is only legal when no SUPPORT rows exist.
 */
export class SupportNotificationType1792000000003 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    // PG 12+: ADD VALUE is allowed inside a transaction as long as the new
    // value is not USED in the same transaction (templates migrate next).
    await queryRunner.query(`
      ALTER TYPE notification.notifications_type_enum
        ADD VALUE IF NOT EXISTS 'SUPPORT' AFTER 'MARKETING';
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Documented type rebuild (additive enum values are irreversible).
    await queryRunner.query(`
      CREATE TYPE notification.notifications_type_enum_rebuild AS ENUM
        ('REMINDER', 'ESCALATION', 'SYSTEM', 'MARKETING');
    `);
    await queryRunner.query(
      `ALTER TABLE notification.notifications ALTER COLUMN type DROP DEFAULT;`,
    );
    await queryRunner.query(`
      ALTER TABLE notification.notifications
        ALTER COLUMN type TYPE notification.notifications_type_enum_rebuild
        USING (type::text::notification.notifications_type_enum_rebuild);
    `);
    await queryRunner.query(`
      ALTER TABLE notification.notifications
        ALTER COLUMN type SET DEFAULT 'SYSTEM'::notification.notifications_type_enum_rebuild;
    `);
    await queryRunner.query(`DROP TYPE notification.notifications_type_enum;`);
    await queryRunner.query(`
      ALTER TYPE notification.notifications_type_enum_rebuild
        RENAME TO notifications_type_enum;
    `);
  }
}
