import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * OPS-034 — Admin organization rosters:
 *  1. `orgs.read` permission (roster viewing is a READ surface, distinct from
 *     `org.member.manage`) seeded to the admin role only. `support_supervisor`
 *     does not exist in the locked role vocabulary.
 *  2. `pharmacy.pharmacies.verification_status` index — the pharmacies roster
 *     filters on it (the doctors table already carries the matching index).
 * Additive only; no column or constraint changes.
 */
export class AdminRosters1791000000004 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `INSERT INTO auth.permissions (code, description)
       VALUES ('orgs.read', 'View admin organization / pharmacy / doctor rosters')
       ON CONFLICT (code) DO NOTHING`,
    );
    await queryRunner.query(
      `INSERT INTO auth.role_permissions (role, permission_id)
       SELECT 'admin', permission_id FROM auth.permissions WHERE code = 'orgs.read'
       ON CONFLICT (role, permission_id) DO NOTHING`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS pharmacies_verification_status_idx
       ON pharmacy.pharmacies (verification_status)`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX IF EXISTS pharmacy.pharmacies_verification_status_idx`,
    );
    await queryRunner.query(
      `DELETE FROM auth.role_permissions
       WHERE role = 'admin'
         AND permission_id IN (SELECT permission_id FROM auth.permissions WHERE code = 'orgs.read')`,
    );
    await queryRunner.query(
      `DELETE FROM auth.permissions WHERE code = 'orgs.read'`,
    );
  }
}
