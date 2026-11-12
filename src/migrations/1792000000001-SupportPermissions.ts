import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * OPS-041 — Support authorization permission vocabulary (OPS-004 decision
 * #6: sub-roles are PERMISSIONS, never new roles — the auth role CHECK is
 * NOT touched). Seeded to the admin role only as the reference grant;
 * support-team members receive them through real operational grants.
 * Context permissions are deliberately split: read_basic ≠ read_care and
 * NO L3 context permission exists (OPS-004 #4 — L3 is forbidden).
 */
const SUPPORT_PERMISSIONS: Array<[string, string]> = [
  [
    'support.ticket.read',
    'Read support tickets within the own organization scope',
  ],
  ['support.ticket.create', 'Open support tickets'],
  [
    'support.ticket.reply',
    'Reply to support tickets (customer-visible messages)',
  ],
  ['support.ticket.assign', 'Assign/reassign support tickets'],
  [
    'support.ticket.status',
    'Change support ticket status (lifecycle state machine)',
  ],
  ['support.ticket.priority', 'Change support ticket priority'],
  ['support.ticket.category', 'Change support ticket category'],
  ['support.ticket.note_internal', 'Write INTERNAL (team-only) notes'],
  [
    'support.ticket.escalate',
    'Escalate / supervisor-level lifecycle operations',
  ],
  [
    'support.context.read_basic',
    'Read customer account/product context (L0/L1)',
  ],
  [
    'support.context.read_care',
    'Read the minimum-necessary care summary (L2-band, audited)',
  ],
];

export class SupportPermissions1792000000001 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    for (const [code, description] of SUPPORT_PERMISSIONS) {
      await queryRunner.query(
        `INSERT INTO auth.permissions (code, description)
         VALUES ($1, $2)
         ON CONFLICT (code) DO NOTHING`,
        [code, description],
      );
    }
    await queryRunner.query(
      `INSERT INTO auth.role_permissions (role, permission_id)
       SELECT 'admin', permission_id FROM auth.permissions
       WHERE code IN (${SUPPORT_PERMISSIONS.map((_, i) => `$${i + 1}`).join(',')})
       ON CONFLICT (role, permission_id) DO NOTHING`,
      SUPPORT_PERMISSIONS.map(([code]) => code),
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DELETE FROM auth.role_permissions
       WHERE permission_id IN (SELECT permission_id FROM auth.permissions WHERE code LIKE 'support.%')`,
    );
    await queryRunner.query(
      `DELETE FROM auth.permissions WHERE code LIKE 'support.%'`,
    );
  }
}
