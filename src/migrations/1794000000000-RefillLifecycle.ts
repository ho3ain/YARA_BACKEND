import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * OPS-060 — refill lifecycle hardening (additive only; NO destructive
 * change):
 *
 *  1. CHECK constraint pinning the LOCKED status vocabulary
 *     (PENDING | APPROVED | REJECTED | FULFILLED). Added NOT VALID first,
 *     then VALIDATEd, so pre-existing rows are proven compliant without a
 *     long exclusive lock. The existing `status` column (varchar(16),
 *     NOT NULL, DEFAULT 'PENDING') is untouched otherwise.
 *  2. Composite index (pharmacy_id, status, created_at) for the pharmacy
 *     inbox workload (`WHERE pharmacy_id = $1 [AND status = $2]
 *     ORDER BY created_at DESC`) — the existing standalone indexes
 *     (pharmacy_id, status) cannot serve that ordering; the standalone
 *     `status` index stays (used by status-only scans, e.g. admin pending
 *     aggregates and the partial PENDING-unique machinery).
 */
export class RefillLifecycle1794000000000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE pharmacy.refill_requests
         ADD CONSTRAINT CK_refill_requests_status
         CHECK ("status" IN ('PENDING', 'APPROVED', 'REJECTED', 'FULFILLED'))
         NOT VALID`,
    );
    await queryRunner.query(
      `ALTER TABLE pharmacy.refill_requests
         VALIDATE CONSTRAINT CK_refill_requests_status`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS IX_refill_requests_pharmacy_status_created
         ON pharmacy.refill_requests ("pharmacy_id", "status", "created_at")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX IF EXISTS pharmacy.IX_refill_requests_pharmacy_status_created`,
    );
    await queryRunner.query(
      `ALTER TABLE pharmacy.refill_requests
         DROP CONSTRAINT IF EXISTS CK_refill_requests_status`,
    );
  }
}
