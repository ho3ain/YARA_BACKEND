import { Pool } from 'pg';

import { SuperAdminFoundation1797000000000 } from './1797000000000-SuperAdminFoundation';

/**
 * SUPER-ADMIN FOUNDATION — regression gate for the super_admin grant.
 *
 * Two layers, mirroring the locked support-role-permissions.db.spec pattern:
 *
 *  1. UNIT (always runs): the migration issues exactly the additive,
 *     idempotent statements it promises — both role CHECK constraints are
 *     recreated with the seven-role vocabulary, and the grant is a
 *     data-driven copy of the admin role's permissions with
 *     ON CONFLICT DO NOTHING (re-running is a no-op, never a duplicate).
 *
 *  2. DB-GATED (RUN_DB_TESTS=1): after migrations, `super_admin` really holds
 *     every permission `admin` holds in auth.role_permissions — because
 *     PermissionsService.loadForUser resolves grants from the role alone, a
 *     missing row means 403 no matter how correct the guards are (the
 *     RV-B018 lesson). The skip is LOUD, never a silent pass.
 */

function recordingRunner() {
  const statements: string[] = [];
  return {
    statements,
    queryRunner: {
      query: jest.fn(async (sql: string) => {
        statements.push(sql.replace(/\s+/g, ' ').trim());
        return [];
      }),
    },
  };
}

describe('SuperAdminFoundation1797000000000 — migration statements (unit)', () => {
  it('up() recreates BOTH role CHECK constraints with super_admin included and copies every admin grant idempotently', async () => {
    const { statements, queryRunner } = recordingRunner();
    await new SuperAdminFoundation1797000000000().up(queryRunner as never);

    const joined = statements.join('\n');
    // users.role CHECK
    expect(joined).toContain(
      'DROP CONSTRAINT IF EXISTS "CHK_users_role_allowed"',
    );
    // CONSTRAINT-NAME FIX regression: the six-role CHECKs are stored
    // LOWERCASE on a migrations-built database (unquoted CREATE TABLE names
    // are folded by PostgreSQL); dropping only the mixed-case spelling left
    // the six-role constraint in place and failed the grant INSERT.
    expect(joined).toContain(
      'DROP CONSTRAINT IF EXISTS chk_users_role_allowed',
    );
    expect(joined).toMatch(
      /ADD CONSTRAINT "CHK_users_role_allowed"\s+CHECK \("role" IN \('admin', 'caregiver', 'doctor', 'patient', 'pharmacist', 'super_admin', 'support'\)\)/,
    );
    // role_permissions.role CHECK
    expect(joined).toContain(
      'DROP CONSTRAINT IF EXISTS "CHK_role_permissions_role"',
    );
    expect(joined).toContain(
      'DROP CONSTRAINT IF EXISTS chk_role_permissions_role',
    );
    expect(joined).toMatch(
      /ADD CONSTRAINT "CHK_role_permissions_role"\s+CHECK \(role IN \('admin', 'caregiver', 'doctor', 'patient', 'pharmacist', 'super_admin', 'support'\)\)/,
    );
    // the grant: every admin permission, data-driven, conflict-safe
    expect(joined).toContain(
      'INSERT INTO auth.role_permissions (role, permission_id)',
    );
    expect(joined).toContain("SELECT 'super_admin', permission_id");
    expect(joined).toContain("WHERE role = 'admin'");
    expect(joined).toContain('ON CONFLICT (role, permission_id) DO NOTHING');
    // additive only: no DROP TABLE / TRUNCATE / DELETE in up()
    expect(joined).not.toMatch(/DROP TABLE|TRUNCATE|DELETE FROM/i);
  });

  it('up() is deterministic — a second run issues the identical statement set (re-runnable, no duplicates possible)', async () => {
    const first = recordingRunner();
    const second = recordingRunner();
    const migration = new SuperAdminFoundation1797000000000();
    await migration.up(first.queryRunner as never);
    await migration.up(second.queryRunner as never);
    expect(second.statements).toEqual(first.statements);
  });

  it('down() removes ONLY what up() added and restores the six-role CHECKs', async () => {
    const { statements, queryRunner } = recordingRunner();
    await new SuperAdminFoundation1797000000000().down(queryRunner as never);

    const joined = statements.join('\n');
    expect(joined).toContain(
      "DELETE FROM auth.role_permissions WHERE role = 'super_admin'",
    );
    expect(joined).toMatch(
      /CHECK \("role" IN \('admin', 'caregiver', 'doctor', 'patient', 'pharmacist', 'support'\)\)/,
    );
    // down never touches user rows: demoting existing super_admins is an
    // explicit operator step (the restored CHECK fails loudly until then).
    expect(joined).not.toMatch(/UPDATE auth\.users|DELETE FROM auth\.users/i);
  });
});

const enabled = process.env.RUN_DB_TESTS === '1';
const describeDb = enabled ? describe : describe.skip;

if (!enabled) {
  // Loud, actionable skip — not a silent green.

  console.warn(
    '[super-admin-role-permissions.db.spec] DB section SKIPPED: RUN_DB_TESTS is not "1". ' +
      'It verifies the super_admin grant against a real migrated PostgreSQL. Run it with: ' +
      'RUN_DB_TESTS=1 npx jest src/migrations/super-admin-role-permissions.db.spec.ts',
  );
}

describeDb('SUPER-ADMIN FOUNDATION grants (real database)', () => {
  let pool: Pool;

  beforeAll(async () => {
    pool = new Pool({
      host: process.env.DB_HOST ?? 'localhost',
      port: Number(process.env.DB_PORT) || 5432,
      user: process.env.DB_USERNAME ?? 'postgres',
      password: process.env.DB_PASSWORD ?? '',
      database: process.env.DB_NAME ?? 'salamat_application',
      max: 2,
      connectionTimeoutMillis: 5000,
    });
  });

  afterAll(async () => {
    await pool?.end();
  });

  const codesFor = async (role: string): Promise<string[]> => {
    const { rows } = await pool.query<{ code: string }>(
      `SELECT p.code
         FROM auth.role_permissions rp
         JOIN auth.permissions p ON p.permission_id = rp.permission_id
        WHERE rp.role = $1
        ORDER BY p.code`,
      [role],
    );
    return rows.map((r) => r.code);
  };

  it('super_admin holds EVERY permission admin holds (no dangling grant, no missing surface)', async () => {
    const admin = await codesFor('admin');
    const superAdmin = await codesFor('super_admin');
    expect(admin.length).toBeGreaterThan(0);
    for (const code of admin) {
      expect(superAdmin).toContain(code);
    }
  });

  it('the admin surface codes the task requires are all granted to super_admin', async () => {
    const superAdmin = await codesFor('super_admin');
    for (const code of [
      'admin.overview.read',
      'users.read',
      'users.manage',
      'users.pii.read',
      'audit.read',
      'audit.export',
      'orgs.read',
      'org.verify',
      'org.member.manage',
      'support.category.manage',
    ]) {
      expect(superAdmin).toContain(code);
    }
  });

  it('the users.role CHECK accepts super_admin and still rejects invented roles', async () => {
    const { rows } = await pool.query<{ def: string }>(
      `SELECT pg_get_constraintdef(oid) AS def
         FROM pg_constraint
        WHERE conname = 'CHK_users_role_allowed'`,
    );
    expect(rows[0]?.def).toContain('super_admin');
    expect(rows[0]?.def).not.toContain('superadmin');
  });
});
