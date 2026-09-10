import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * OPS-042 — ticket lifecycle persistence: resolve() REQUIRES a written
 * resolution summary (locked requirement), so the ticket carries it.
 * Additive; no existing column touched.
 */
export class SupportLifecycle1792000000002 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE communication.chat_conversations
        ADD COLUMN IF NOT EXISTS resolution_summary character varying(2000);
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE communication.chat_conversations
        DROP COLUMN IF EXISTS resolution_summary;
    `);
  }
}
