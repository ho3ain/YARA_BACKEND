/**
 * OPS-014 — verification workflow for professionals (pharmacy / doctor).
 *
 * Completes the verification model the roadmap splits across OPS-013/014:
 *
 *   - `verification_status` becomes a real, CHECK-constrained lifecycle
 *     state on BOTH professional kinds: 'PENDING' | 'APPROVED' | 'REJECTED'
 *     (the roadmap's vocabulary — nothing invented). Every professional
 *     starts PENDING: existing NULL rows are stamped PENDING (they are,
 *     factually, unverified professionals awaiting review) and the columns
 *     become NOT NULL DEFAULT 'PENDING', so "never entered a workflow" stops
 *     being an expressible — and unanswerable — state.
 *   - `verified_note` on both kinds: the rejection/approval reason the admin
 *     writes (required on reject by the service).
 *   - Partial indexes on the pending rows — the exact pattern the roadmap
 *     cites (`refill_requests` partial unique) — so the Admin verification
 *     queue ("verification pending" alert, spec §8.1) reads real rows.
 *   - Seed `org.verify` → admin (the queue's permission).
 *
 * Non-destructive: additive columns, one backfill of NULL→PENDING (the state
 * those rows already truthfully meant), constraint over that same vocabulary.
 */
import { MigrationInterface, QueryRunner } from 'typeorm';

export class VerificationWorkflow1790000000004 implements MigrationInterface {
  name = 'VerificationWorkflow1790000000004';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // doctors: note + state hardening
    await queryRunner.query(`
      ALTER TABLE user_profiles.doctors ADD COLUMN IF NOT EXISTS verified_note varchar(500)
    `);
    await queryRunner.query(
      `UPDATE user_profiles.doctors SET verification_status = 'PENDING' WHERE verification_status IS NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE user_profiles.doctors ALTER COLUMN verification_status SET DEFAULT 'PENDING'`,
    );
    await queryRunner.query(
      `ALTER TABLE user_profiles.doctors ALTER COLUMN verification_status SET NOT NULL`,
    );
    await queryRunner.query(`
      ALTER TABLE user_profiles.doctors
        ADD CONSTRAINT CHK_doctors_verification_status
          CHECK (verification_status IN ('PENDING', 'APPROVED', 'REJECTED'))
    `);

    // pharmacies: status + note (verified_at/by landed in OPS-013)
    await queryRunner.query(`
      ALTER TABLE pharmacy.pharmacies ADD COLUMN IF NOT EXISTS verification_status varchar(30) DEFAULT 'PENDING'
    `);
    await queryRunner.query(`
      ALTER TABLE pharmacy.pharmacies ADD COLUMN IF NOT EXISTS verified_note varchar(500)
    `);
    await queryRunner.query(
      `UPDATE pharmacy.pharmacies SET verification_status = 'PENDING' WHERE verification_status IS NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE pharmacy.pharmacies ALTER COLUMN verification_status SET NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE pharmacy.pharmacies ALTER COLUMN verification_status SET DEFAULT 'PENDING'`,
    );
    await queryRunner.query(`
      ALTER TABLE pharmacy.pharmacies
        ADD CONSTRAINT CHK_pharmacies_verification_status
          CHECK (verification_status IN ('PENDING', 'APPROVED', 'REJECTED'))
    `);

    // The queue indexes: only PENDING rows (the alert reads real rows).
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS IX_doctors_pending_verification
        ON user_profiles.doctors (verification_status) WHERE verification_status = 'PENDING'
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS IX_pharmacies_pending_verification
        ON pharmacy.pharmacies (verification_status) WHERE verification_status = 'PENDING'
    `);

    // Seed the queue permission (data migration — the reference grant).
    await queryRunner.query(`
      INSERT INTO auth.permissions (code, description)
      VALUES ('org.verify',
              'Verify professionals: approve/reject pharmacy and doctor verification requests')
      ON CONFLICT (code) DO NOTHING
    `);
    await queryRunner.query(`
      INSERT INTO auth.role_permissions (role, permission_id)
      SELECT 'admin', permission_id FROM auth.permissions WHERE code = 'org.verify'
      ON CONFLICT (role, permission_id) DO NOTHING
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DELETE FROM auth.role_permissions WHERE permission_id = (SELECT permission_id FROM auth.permissions WHERE code = 'org.verify')`,
    );
    await queryRunner.query(
      `DELETE FROM auth.permissions WHERE code = 'org.verify'`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS pharmacy.IX_pharmacies_pending_verification`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS user_profiles.IX_doctors_pending_verification`,
    );
    await queryRunner.query(
      `ALTER TABLE pharmacy.pharmacies DROP CONSTRAINT IF EXISTS CHK_pharmacies_verification_status`,
    );
    await queryRunner.query(
      `ALTER TABLE pharmacy.pharmacies ALTER COLUMN verification_status DROP NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE pharmacy.pharmacies ALTER COLUMN verification_status DROP DEFAULT`,
    );
    await queryRunner.query(
      `ALTER TABLE pharmacy.pharmacies DROP COLUMN IF EXISTS verification_status`,
    );
    await queryRunner.query(
      `ALTER TABLE pharmacy.pharmacies DROP COLUMN IF EXISTS verified_note`,
    );
    await queryRunner.query(
      `ALTER TABLE user_profiles.doctors DROP CONSTRAINT IF EXISTS CHK_doctors_verification_status`,
    );
    await queryRunner.query(
      `ALTER TABLE user_profiles.doctors ALTER COLUMN verification_status DROP NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE user_profiles.doctors ALTER COLUMN verification_status DROP DEFAULT`,
    );
    await queryRunner.query(
      `UPDATE user_profiles.doctors SET verification_status = NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE user_profiles.doctors DROP COLUMN IF EXISTS verified_note`,
    );
  }
}
