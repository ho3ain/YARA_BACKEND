import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * RV-B018 (P1) — grant the support permission vocabulary to the `support` role.
 *
 * WHAT WAS BROKEN
 * ---------------
 * Migration 1792000000001-SupportPermissions seeded the eleven `support.*`
 * permission codes to the `admin` role only, "as the reference grant", with the
 * note that "support-team members receive them through real operational
 * grants". No such operational grant mechanism exists: `auth.role_permissions`
 * is keyed by ROLE, and PermissionsService.loadForUser() resolves permissions
 * from the user's role alone. There is therefore no path by which a user whose
 * role is `support` can ever hold a `support.*` permission.
 *
 * Meanwhile the product treats `support` as a first-class assignable staff role:
 *   - CreateStaffUserDto whitelists UserRole.SUPPORT for POST /admin/users/
 *   - PATCH /admin/users/:user_id/role can move an account to SUPPORT
 *   - the Operations Panel's AdminUsersPage lists "support" in its role dropdown
 *
 * RESULT: an administrator can create a support agent through the real product
 * UI, and that agent is then refused by every permission-guarded support route
 * (403 SUPPORT_PERMISSION_DENIED) — the support inbox, ticket detail, replies,
 * assignment, status, priority, category and customer context are all
 * unreachable. The support workspace is unusable for the role the product
 * offers. Reproduced against a running instance in
 * qa/out/security-matrix-full.json as ORG-006 / PRIV-002.
 *
 * THE FIX
 * -------
 * Grant exactly the support vocabulary defined by 1792000000001 to the
 * `support` role. This is the smallest safe fix:
 *   - it adds grants only; no existing grant is removed or widened
 *   - the `admin` reference grant is untouched
 *   - the auth role CHECK constraint is not touched
 *   - it grants NOTHING outside the support domain: no users.*, no orgs.read,
 *     no org.member.manage, no audit.*, no support.category.manage (category
 *     taxonomy administration stays with `admin`)
 *   - the L2/L3 boundary is preserved: read_basic and read_care are granted as
 *     defined, and no L3 context permission exists to grant
 *
 * Cross-organisation isolation is unaffected: it is enforced by the support
 * services from the actor's own organisation membership, not by these codes
 * (verified: ORG-002/003/004 returned 403 for a cross-org ticket).
 */
const SUPPORT_ROLE = 'support';

const SUPPORT_PERMISSION_CODES = [
  'support.ticket.read',
  'support.ticket.create',
  'support.ticket.reply',
  'support.ticket.assign',
  'support.ticket.status',
  'support.ticket.priority',
  'support.ticket.category',
  'support.ticket.note_internal',
  'support.ticket.escalate',
  'support.context.read_basic',
  'support.context.read_care',
];

export class SupportRolePermissions1795100000000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `INSERT INTO auth.role_permissions (role, permission_id)
       SELECT $1, permission_id FROM auth.permissions
       WHERE code IN (${SUPPORT_PERMISSION_CODES.map((_, i) => `$${i + 2}`).join(',')})
       ON CONFLICT (role, permission_id) DO NOTHING`,
      [SUPPORT_ROLE, ...SUPPORT_PERMISSION_CODES],
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DELETE FROM auth.role_permissions
       WHERE role = $1
         AND permission_id IN (
           SELECT permission_id FROM auth.permissions WHERE code LIKE 'support.%'
         )`,
      [SUPPORT_ROLE],
    );
  }
}
