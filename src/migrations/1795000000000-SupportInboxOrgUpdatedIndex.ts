import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * OPS-113 — ADDITIVE, index-only, evidence-based.
 *
 * The support inbox (GET /support/tickets) always filters the pinned support
 * organization and orders by updated_at DESC with LIMIT/OFFSET pagination.
 * EXPLAIN (ANALYZE, BUFFERS) on a 100k-ticket dataset showed the shipped
 * indexes could not serve that shape: every inbox request scanned and sorted
 * the whole organization (~20-26 ms per page-1 request, growing linearly).
 * With (organization_id, updated_at DESC) the planner walks the index and
 * stops after LIMIT rows (~0.2-0.3 ms measured before/after in the OPS-113
 * report; the status-filtered variant is served by the same index, so no
 * additional (organization_id, status, …) index was added).
 *
 * No schema semantics change; reversible (down drops exactly this index).
 */
export class SupportInboxOrgUpdatedIndex1795000000000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS ix_support_conversations_org_updated_at
         ON communication.chat_conversations (organization_id, updated_at DESC)`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX IF EXISTS communication.ix_support_conversations_org_updated_at`,
    );
  }
}
