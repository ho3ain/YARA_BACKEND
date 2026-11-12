import { MigrationInterface, QueryRunner } from 'typeorm';

/** Explicit nondelegatable operational permission, still superadmin-only.
 * Does not add exceptions to the operational route permission contract. */
export class ProviderDelegationPermission1799900002019 implements MigrationInterface {
  name = 'ProviderDelegationPermission1799900002019';
  async up(q: QueryRunner): Promise<void> {
    await q.query(
      `INSERT INTO auth.permissions(code,description) VALUES('provider.delegation.manage','Manage narrowly scoped provider reviewer roles; superadmin only') ON CONFLICT(code) DO NOTHING`,
    );
    await q.query(
      `INSERT INTO auth.role_permissions(role,permission_id) SELECT 'super_admin',permission_id FROM auth.permissions WHERE code='provider.delegation.manage' ON CONFLICT DO NOTHING`,
    );
  }
  async down(q: QueryRunner): Promise<void> {
    await q.query(
      `DELETE FROM auth.role_permissions WHERE permission_id IN(SELECT permission_id FROM auth.permissions WHERE code='provider.delegation.manage')`,
    );
    await q.query(
      `DELETE FROM auth.permissions WHERE code='provider.delegation.manage'`,
    );
  }
}
