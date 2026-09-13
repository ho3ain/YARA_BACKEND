import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * OPS-063 — ADDITIVE, backward-compatible: optional `context_page` on
 * support tickets (the mobile screen a ticket was reported FROM —
 * context-preservation playbook). Pure provenance metadata: never an
 * authorization input, never required; NULL for all pre-existing rows.
 * Vocabulary is locked (CHECK) to the six shipped screens.
 */
export class SupportTicketContextPage1794000000003 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE communication.chat_conversations
         ADD COLUMN IF NOT EXISTS context_page varchar(20)`,
    );
    await queryRunner.query(
      `ALTER TABLE communication.chat_conversations
         DROP CONSTRAINT IF EXISTS CHK_support_ticket_context_page`,
    );
    await queryRunner.query(
      `ALTER TABLE communication.chat_conversations
         ADD CONSTRAINT CHK_support_ticket_context_page
         CHECK ("context_page" IS NULL OR "context_page" IN
           ('today', 'treatment', 'settings', 'export', 'reminder', 'content'))`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE communication.chat_conversations
         DROP CONSTRAINT IF EXISTS CHK_support_ticket_context_page`,
    );
    await queryRunner.query(
      `ALTER TABLE communication.chat_conversations
         DROP COLUMN IF EXISTS context_page`,
    );
  }
}
