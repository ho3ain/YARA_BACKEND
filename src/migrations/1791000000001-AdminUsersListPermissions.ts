import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * OPS-031 — seed the Admin Users read permissions (data migration).
 *
 * `users.read` gates `GET /admin/users` (the workspace list); `users.pii.read`
 * decides whether the SAME response carries unmasked email/phone or the
 * masked projection. Both follow the OPS-011 seeding pattern, both additive,
 * `down()` removes only what was added. The write surface (`users.manage`)
 * is untouched.
 */
export class AdminUsersListPermissions1791000000001 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      INSERT INTO auth.permissions (code, description)
      VALUES
        ('users.read', 'Read the admin users list (masked PII by default)'),
        ('users.pii.read', 'See unmasked email/phone in admin user surfaces')
      ON CONFLICT (code) DO NOTHING
    `);

    await queryRunner.query(`
      INSERT INTO auth.role_permissions (role, permission_id)
      SELECT 'admin', permission_id FROM auth.permissions WHERE code IN ('users.read', 'users.pii.read')
      ON CONFLICT (role, permission_id) DO NOTHING
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DELETE FROM auth.role_permissions
      WHERE permission_id IN (SELECT permission_id FROM auth.permissions WHERE code IN ('users.read', 'users.pii.read'))
    `);
    await queryRunner.query(`
      DELETE FROM auth.permissions WHERE code IN ('users.read', 'users.pii.read')
    `);
  }
}
