import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * OPS-030 — seed the Admin Overview permission (data migration).
 *
 * `admin.overview.read` gates `GET /admin/overview` (aggregate, non-PII
 * operational counts). The reference grant goes to `admin`, following the
 * exact OPS-011 permission-foundation pattern (INSERT ... ON CONFLICT DO
 * NOTHING, role grant idempotent). Additive only: no table, no column, no
 * destructive statement; `down()` removes only what this migration added.
 */
export class AdminOverviewPermission1791000000000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      INSERT INTO auth.permissions (code, description)
      VALUES ('admin.overview.read',
              'Read the aggregate admin overview (GET /admin/overview, non-PII operational counts)')
      ON CONFLICT (code) DO NOTHING
    `);

    await queryRunner.query(`
      INSERT INTO auth.role_permissions (role, permission_id)
      SELECT 'admin', permission_id FROM auth.permissions WHERE code = 'admin.overview.read'
      ON CONFLICT (role, permission_id) DO NOTHING
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DELETE FROM auth.role_permissions
      WHERE permission_id IN (SELECT permission_id FROM auth.permissions WHERE code = 'admin.overview.read')
    `);
    await queryRunner.query(`
      DELETE FROM auth.permissions WHERE code = 'admin.overview.read'
    `);
  }
}
