/**
 * OPS-011 — Permission foundation tables.
 *
 * Turns "role" into named, revocable permissions:
 *
 *   auth.permissions      — the catalog: one row per canonical permission code
 *                           (`domain.resource.action`), UNIQUE(code).
 *   auth.role_permissions — the grant: which UserRole holds which permission,
 *                           PK(role, permission_id), FK to the catalog with
 *                           ON DELETE CASCADE.
 *
 * There is deliberately no `roles` table: the role identity in this product is
 * the `UserRole` enum on `auth.users`, and the migration from OPS-010 already
 * CHECK-constrains it. The grant table references that same vocabulary via a
 * CHECK instead of inventing a parallel role entity in the foundation step.
 *
 * The seed is the roadmap-mandated reference data (a data migration, not test
 * data): exactly the permission this phase enforces today — `users.manage`,
 * held by `admin`. Every future permission is added by its own step with its
 * own enforcement point, never speculatively.
 */
import { MigrationInterface, QueryRunner } from 'typeorm';

export class PermissionFoundation1790000000001 implements MigrationInterface {
  name = 'PermissionFoundation1790000000001';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS auth.permissions (
        permission_id uuid NOT NULL DEFAULT uuid_generate_v4(),
        code          varchar(100) NOT NULL,
        description   varchar(255),
        created_at    timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT PK_permissions PRIMARY KEY (permission_id),
        CONSTRAINT UQ_permissions_code UNIQUE (code)
      )
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS auth.role_permissions (
        role          varchar(50) NOT NULL,
        permission_id uuid NOT NULL,
        granted_at    timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT PK_role_permissions PRIMARY KEY (role, permission_id),
        CONSTRAINT CHK_role_permissions_role
          CHECK (role IN ('admin', 'caregiver', 'doctor', 'patient', 'pharmacist', 'support')),
        CONSTRAINT FK_role_permissions_permission
          FOREIGN KEY (permission_id) REFERENCES auth.permissions(permission_id) ON DELETE CASCADE
      )
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS IX_role_permissions_permission
        ON auth.role_permissions (permission_id)
    `);

    await queryRunner.query(`
      INSERT INTO auth.permissions (code, description)
      VALUES ('users.manage',
              'Manage staff accounts: provision, re-role, suspend (admin/users surface)')
      ON CONFLICT (code) DO NOTHING
    `);

    await queryRunner.query(`
      INSERT INTO auth.role_permissions (role, permission_id)
      SELECT 'admin', permission_id FROM auth.permissions WHERE code = 'users.manage'
      ON CONFLICT (role, permission_id) DO NOTHING
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS auth.role_permissions`);
    await queryRunner.query(`DROP TABLE IF EXISTS auth.permissions`);
  }
}
