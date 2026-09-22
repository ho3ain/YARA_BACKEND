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
 * CONSTRAINT-NAME FIX (Admin-Workspace-403): the six-role CHECK on
 * `auth.role_permissions` was created INSIDE a `CREATE TABLE` statement with
 * an UNQUOTED name (`CONSTRAINT CHK_role_permissions_role ...`), so
 * PostgreSQL folded and stored it as `chk_role_permissions_role`
 * (lowercase). The originally shipped version of this migration dropped
 * only the QUOTED mixed-case spelling `"CHK_role_permissions_role"` — a
 * no-op on a migrations-built database — then ADDed a second, mixed-case
 * constraint and finally FAILED the grant INSERT against the still-present
 * six-role lowercase one (`chk_role_permissions_role`). The migration
 * therefore could never apply on the canonical `npm run migration:run`
 * path, leaving `super_admin` with ZERO grants and every permission-gated
 * admin surface answering 403 PERMISSION_DENIED. It has no recorded
 * successful application on any migrations-built database (the run is one
 * transaction and always rolled back), so correcting the file in place is
 * safe; on a synchronize-built database where the earlier version did
 * record itself, re-running is impossible and the statements below are
 * idempotent anyway. The fix drops BOTH spellings before adding the
 * seven-role constraint once.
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
    // A synchronize-built database (or an earlier run of the pre-fix
    // migration) may instead carry the lowercase spelling — drop it too so
    // the seven-role constraint is added exactly once.
    await queryRunner.query(`
      ALTER TABLE "auth"."users"
        DROP CONSTRAINT IF EXISTS chk_users_role_allowed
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
    // THE ACTUAL STORED NAME on a migrations-built database: the six-role
    // CHECK was created unquoted inside CREATE TABLE (migration
    // 1790000000001) and PostgreSQL stored it lowercase. Without dropping
    // this spelling the grant INSERT below violates it and the whole
    // migration — and with it every super_admin grant — rolls back.
    await queryRunner.query(`
      ALTER TABLE "auth"."role_permissions"
        DROP CONSTRAINT IF EXISTS chk_role_permissions_role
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
    // Also drop the lowercase spelling the pre-fix database may still carry,
    // so the restored six-role CHECK exists exactly once.
    await queryRunner.query(`
      ALTER TABLE "auth"."role_permissions"
        DROP CONSTRAINT IF EXISTS chk_role_permissions_role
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
        DROP CONSTRAINT IF EXISTS chk_users_role_allowed
    `);
    await queryRunner.query(`
      ALTER TABLE "auth"."users"
        ADD CONSTRAINT "CHK_users_role_allowed"
        CHECK ("role" IN (${SIX_ROLES}))
    `);
  }
}
