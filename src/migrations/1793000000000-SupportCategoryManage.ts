import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * OPS-054 — management permission for the support taxonomy (the roadmap's
 * Admin support management surface). Seeded to the `admin` role as the
 * reference grant — the SAME mechanism every other permission uses
 * (1792000000001-SupportPermissions, 1791000000000-AdminOverviewPermission):
 * operational grants to real support-team members happen through
 * auth.role_permissions/permissions grants, never a new role (OPS-004 #6).
 *
 * The controller additionally enforces the live membership policy
 * (platform admin OR active supervisor/admin of a support-team org) inside
 * the service — fail-closed and deny-audited.
 */
export class SupportCategoryManage1793000000000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `INSERT INTO auth.permissions (code, description)
       VALUES ('support.category.manage',
               'Manage support ticket categories (create / rename / enable-disable)')
       ON CONFLICT (code) DO NOTHING`,
    );
    await queryRunner.query(
      `INSERT INTO auth.role_permissions (role, permission_id)
       SELECT 'admin', permission_id FROM auth.permissions WHERE code = 'support.category.manage'
       ON CONFLICT (role, permission_id) DO NOTHING`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DELETE FROM auth.role_permissions
       WHERE permission_id = (SELECT permission_id FROM auth.permissions WHERE code = 'support.category.manage')`,
    );
    await queryRunner.query(
      `DELETE FROM auth.permissions WHERE code = 'support.category.manage'`,
    );
  }
}
