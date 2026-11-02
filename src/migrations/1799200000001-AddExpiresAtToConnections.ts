import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * G-01 / G-12 — Relationship expiration on Connection.
 *
 * Adds `expires_at` to `connections` so caregiver relationships can have
 * a defined end date. When the expiry passes, the connection is treated
 * as expired (access denied) without requiring an explicit revoke.
 *
 * - `expires_at`: nullable timestamptz; NULL = no expiry (indefinite).
 * - Index on `expires_at` for cleanup jobs.
 *
 * Additive, backward-compatible: existing connections keep NULL expiry.
 */
export class AddExpiresAtToConnections1799200000001
  implements MigrationInterface
{
  name = 'AddExpiresAtToConnections1799200000001';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "connections"
        ADD COLUMN IF NOT EXISTS "expires_at" timestamptz
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IX_connections_expires_at"
        ON "connections" ("expires_at")
        WHERE "expires_at" IS NOT NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP INDEX IF EXISTS "IX_connections_expires_at"
    `);
    await queryRunner.query(`
      ALTER TABLE "connections"
        DROP COLUMN IF EXISTS "expires_at"
    `);
  }
}
