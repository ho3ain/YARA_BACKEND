import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * SUPER-ADMIN FOUNDATION — the `super_admin` role, end to end at the DB level.
 *
 * Additive only (no table, no column, no data destruction):
 *
 *   1. `auth.users.role` CHECK (`CHK_users_role_allowed`, created by
 *      1790000000000) is recreated with `super_admin` added. The seven-value
 *      list stays alphabetically pinned, exactly like the six-value one.
 *   2. `auth.role_permissions.role` CHECK (`CHK_role_permissions_role`,
 *      created by 1790000000001) is recreated the same way — without it the
 *      grants below could not even be inserted.
 *   3. Grants: `super_admin` receives EVERY permission the `admin` role holds
 *      at migration time (data-driven copy, idempotent ON CONFLICT DO
 *      NOTHING). This follows the locked OPS-011 model — the role walks the
 *      official pipeline (role → role_permissions → PermissionGuard), so
 *      audit, revocation and per-request resolution all keep working. There
 *      is deliberately NO "bypass" row anywhere: a permission super_admin
 *      does not hold is a permission it does not have.
 *
 * The role-only controllers (@Roles(ADMIN) — content/campaign/segment/
 * notification admins) are extended in code to @Roles(ADMIN, SUPER_ADMIN);
 * that is authorization CONFIGURATION on the same official path, not a guard
 * removal.
 *
 * down(): removes the grants and restores the original six-value CHECKs.
 * NOTE: down() will fail while any user still carries role='super_admin'
 * (the restored CHECK forbids it) — demote those accounts first. Failing
 * loudly there is correct; silently rewriting user rows is not.
 */
const SEVEN_ROLES = `'admin', 'caregiver', 'doctor', 'patient', 'pharmacist', 'super_admin', 'support'`;
const SIX_ROLES = `'admin', 'caregiver', 'doctor', 'patient', 'pharmacist', 'support'`;

export class SuperAdminFoundation1797000000000 implements MigrationInterface {
  name = 'SuperAdminFoundation1797000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "auth"."users"
        DROP CONSTRAINT IF EXISTS "CHK_users_role_allowed"
    `);
    await queryRunner.query(`
      ALTER TABLE "auth"."users"
        ADD CONSTRAINT "CHK_users_role_allowed"
        CHECK ("role" IN (${SEVEN_ROLES}))
    `);

    await queryRunner.query(`
      ALTER TABLE "auth"."role_permissions"
        DROP CONSTRAINT IF EXISTS "CHK_role_permissions_role"
    `);
    await queryRunner.query(`
      ALTER TABLE "auth"."role_permissions"
        ADD CONSTRAINT "CHK_role_permissions_role"
        CHECK (role IN (${SEVEN_ROLES}))
    `);

    await queryRunner.query(`
      INSERT INTO auth.role_permissions (role, permission_id)
      SELECT 'super_admin', permission_id
      FROM auth.role_permissions
      WHERE role = 'admin'
      ON CONFLICT (role, permission_id) DO NOTHING
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DELETE FROM auth.role_permissions WHERE role = 'super_admin'
    `);

    await queryRunner.query(`
      ALTER TABLE "auth"."role_permissions"
        DROP CONSTRAINT IF EXISTS "CHK_role_permissions_role"
    `);
    await queryRunner.query(`
      ALTER TABLE "auth"."role_permissions"
        ADD CONSTRAINT "CHK_role_permissions_role"
        CHECK (role IN (${SIX_ROLES}))
    `);

    await queryRunner.query(`
      ALTER TABLE "auth"."users"
        DROP CONSTRAINT IF EXISTS "CHK_users_role_allowed"
    `);
    await queryRunner.query(`
      ALTER TABLE "auth"."users"
        ADD CONSTRAINT "CHK_users_role_allowed"
        CHECK ("role" IN (${SIX_ROLES}))
    `);
  }
}
