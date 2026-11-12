import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * OPS-033 — Audit Center foundation (additive, backward-compatible).
 *
 * The audit table lacked four operational fields the center must expose
 * (WHO/WHAT/WHEN/TARGET/RESULT + org + correlation + ip). They are added as
 * NULLABLE columns with no default rewrite: every existing row stays valid
 * and readable (old rows simply have NULL in the new fields — asserted by
 * the e2e). The WHERE/ORDER patterns of the center get two composite
 * indexes; the existing single-column indexes remain (no duplicates).
 * Permissions `audit.read` / `audit.export` are seeded to `admin` (the
 * roadmap's `support_supervisor` role does not exist in the locked role
 * vocabulary — documented in the phase report).
 */
export class AuditCenterFoundation1791000000003 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE audit.medical_audit_log
        ADD COLUMN IF NOT EXISTS organization_id uuid NULL,
        ADD COLUMN IF NOT EXISTS correlation_id varchar(64) NULL,
        ADD COLUMN IF NOT EXISTS result varchar(20) NULL,
        ADD COLUMN IF NOT EXISTS ip varchar(64) NULL
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS IX_audit_entity_type_created_at
        ON audit.medical_audit_log (entity_type, created_at)
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS IX_audit_performed_by_created_at
        ON audit.medical_audit_log (performed_by, created_at)
    `);

    await queryRunner.query(`
      INSERT INTO auth.permissions (code, description)
      VALUES
        ('audit.read', 'Read the admin audit center'),
        ('audit.export', 'Export audit rows (throttled, audited)')
      ON CONFLICT (code) DO NOTHING
    `);
    await queryRunner.query(`
      INSERT INTO auth.role_permissions (role, permission_id)
      SELECT 'admin', permission_id FROM auth.permissions WHERE code IN ('audit.read', 'audit.export')
      ON CONFLICT (role, permission_id) DO NOTHING
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DELETE FROM auth.role_permissions
      WHERE permission_id IN (SELECT permission_id FROM auth.permissions WHERE code IN ('audit.read', 'audit.export'))
    `);
    await queryRunner.query(`
      DELETE FROM auth.permissions WHERE code IN ('audit.read', 'audit.export')
    `);
    await queryRunner.query(
      `DROP INDEX IF EXISTS audit.IX_audit_performed_by_created_at`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS audit.IX_audit_entity_type_created_at`,
    );
    await queryRunner.query(`
      ALTER TABLE audit.medical_audit_log
        DROP COLUMN IF EXISTS organization_id,
        DROP COLUMN IF EXISTS correlation_id,
        DROP COLUMN IF EXISTS result,
        DROP COLUMN IF EXISTS ip
    `);
  }
}
