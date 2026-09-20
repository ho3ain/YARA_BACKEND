import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Pharmacy Phase-1 — pharmacy scope on connections.
 *
 * ADDITIVE and backward-safe:
 *   - adds NULLABLE `pharmacy_id` to `connections` (NULL for every existing
 *     row — caregiver/doctor connections are untouched, no data rewrite)
 *   - adds the lookup index (pharmacy_id, status) used by the pharmacy-scoped
 *     connection list
 *
 * Only PHARMACY-type connections ever set `pharmacy_id` (at accept time, from
 * the accepting pharmacist's ACTIVE membership — the canonical OPS-012 path).
 * There is deliberately NO foreign key to pharmacy.pharmacies: `connections`
 * lives in the public schema and the pharmacy row may legitimately disappear
 * (deactivation) without cascading into connection history.
 */
export class ConnectionPharmacyScope1795200000000
  implements MigrationInterface
{
  name = 'ConnectionPharmacyScope1795200000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "connections" ADD COLUMN IF NOT EXISTS "pharmacy_id" uuid NULL`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IX_connection_pharmacy" ON "connections" ("pharmacy_id", "status")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX IF EXISTS "IX_connection_pharmacy"`,
    );
    await queryRunner.query(
      `ALTER TABLE "connections" DROP COLUMN IF EXISTS "pharmacy_id"`,
    );
  }
}
