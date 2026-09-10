import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * OPS-032 — seed the Admin User 360 health-read permission (data migration).
 *
 * `users.health.read` gates the admin user-detail HEALTH section ROUTE only.
 * It does NOT by itself grant clinical access: the locked OPS-015
 * AuthorizationPolicyService still decides every clinical view (active
 * connection + `access_reason` for L2+; there is NO admin bypass — signed
 * OPS-004 decision). Additive only; `down()` removes what was added.
 */
export class AdminUserDetailPermissions1791000000002 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      INSERT INTO auth.permissions (code, description)
      VALUES ('users.health.read',
              'Approach the admin user-detail health section (clinical visibility still decided by the health access policy)')
      ON CONFLICT (code) DO NOTHING
    `);

    await queryRunner.query(`
      INSERT INTO auth.role_permissions (role, permission_id)
      SELECT 'admin', permission_id FROM auth.permissions WHERE code = 'users.health.read'
      ON CONFLICT (role, permission_id) DO NOTHING
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DELETE FROM auth.role_permissions
      WHERE permission_id IN (SELECT permission_id FROM auth.permissions WHERE code = 'users.health.read')
    `);
    await queryRunner.query(`
      DELETE FROM auth.permissions WHERE code = 'users.health.read'
    `);
  }
}
