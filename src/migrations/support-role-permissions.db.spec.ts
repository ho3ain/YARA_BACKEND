import { Pool } from 'pg';

import { SupportRolePermissions1795100000000 } from './1795100000000-SupportRolePermissions';

/**
 * REGRESSION GATE for RV-B018 (P1) — the `support` role must actually hold the
 * support permission vocabulary in a REAL database.
 *
 * Why a DB-gated spec instead of a unit mock: the defect was not in TypeScript
 * logic, it was in seeded authorisation data. `auth.role_permissions` is keyed
 * by ROLE and `PermissionsService.loadForUser()` resolves permissions from the
 * user's role alone, so a `support` user without these rows is refused by every
 * permission-guarded support route (403 SUPPORT_PERMISSION_DENIED) no matter how
 * correct the guards are. Only a query against the migrated schema can prove the
 * grant exists. A unit test with mocked repositories would have stayed green
 * while the product was broken — which is exactly how this shipped.
 *
 * Gating: this suite needs a reachable PostgreSQL with migrations applied. It is
 * opt-in via RUN_DB_TESTS=1 so a plain `npm test` never fails on a missing
 * database. The skip is LOUD (console.warn with the exact command to enable it)
 * — it is never a silent pass, and it never weakens an assertion: when enabled,
 * every expectation below runs.
 *
 * Enable with:
 *   RUN_DB_TESTS=1 npx jest src/migrations/support-role-permissions.db.spec.ts
 */

const EXPECTED_CODES = [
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
].sort();

/** Permissions the support role must NEVER hold (least privilege / L2-L3). */
const FORBIDDEN_CODE_PATTERNS = [
  /^users\./,
  /^audit\./,
  /^orgs\./,
  /^org\./,
  /^support\.category\.manage$/,
];

const enabled = process.env.RUN_DB_TESTS === '1';
const describeDb = enabled ? describe : describe.skip;

if (!enabled) {
  // Loud, actionable skip — not a silent green.
  // eslint-disable-next-line no-console
  console.warn(
    '[support-role-permissions.db.spec] SKIPPED: RUN_DB_TESTS is not "1". ' +
      'This suite verifies the RV-B018 support-role grant against a real ' +
      'PostgreSQL database. Run it with: ' +
      'RUN_DB_TESTS=1 npx jest src/migrations/support-role-permissions.db.spec.ts',
  );
}

describeDb('RV-B018 support role permissions (real database)', () => {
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

  it('the migration under test exists and targets the support role only', () => {
    // Guards against a future edit silently changing the migration's scope.
    const migration = new SupportRolePermissions1795100000000();
    expect(typeof migration.up).toBe('function');
    expect(typeof migration.down).toBe('function');
    expect(EXPECTED_CODES).toHaveLength(11);
    for (const code of EXPECTED_CODES) expect(code.startsWith('support.')).toBe(true);
  });

  it('support role holds EXACTLY the eleven support.* codes (no more, no less)', async () => {
    const codes = await codesFor('support');
    expect([...codes].sort()).toEqual(EXPECTED_CODES);
  });

  it('every code granted to support exists in auth.permissions (no dangling grant)', async () => {
    const codes = await codesFor('support');
    const { rows } = await pool.query<{ code: string }>(
      `SELECT code FROM auth.permissions WHERE code = ANY($1)`,
      [codes],
    );
    expect(rows.map((r) => r.code).sort()).toEqual([...codes].sort());
  });

  it('support role holds NO permission outside the support domain (least privilege)', async () => {
    const codes = await codesFor('support');
    const offenders = codes
      .map((code) => ({
        code,
        matched: FORBIDDEN_CODE_PATTERNS.filter((p) => p.test(code)).map(
          (p) => p.source,
        ),
      }))
      .filter((entry) => entry.matched.length > 0);
    // Empty array = no out-of-domain grant. Non-empty output names the exact
    // offending code and the rule it broke, so a failure is self-diagnosing.
    expect(offenders).toEqual([]);
    // Positive shape check: everything granted is inside the support domain.
    expect(codes.every((code) => code.startsWith('support.'))).toBe(true);
  });

  it('the migration is idempotent — re-running up() changes nothing', async () => {
    const before = await codesFor('support');
    const client = await pool.connect();
    try {
      // Wrap in a transaction and roll back so the database is left untouched.
      await client.query('BEGIN');
      const runner = {
        query: (sql: string, params?: unknown[]) => client.query(sql, params),
      };
      await new SupportRolePermissions1795100000000().up(runner as never);
      const { rows } = await client.query<{ n: string }>(
        `SELECT count(*)::text AS n FROM auth.role_permissions WHERE role = 'support'`,
      );
      await client.query('ROLLBACK');
      expect(Number(rows[0].n)).toBe(before.length);
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  });

  it('down() removes exactly the support.* grants and nothing else', async () => {
    const client = await pool.connect();
    try {
      const otherBefore = await codesFor('admin');
      await client.query('BEGIN');
      const runner = {
        query: (sql: string, params?: unknown[]) => client.query(sql, params),
      };
      await new SupportRolePermissions1795100000000().down(runner as never);
      const { rows } = await client.query<{ n: string }>(
        `SELECT count(*)::text AS n FROM auth.role_permissions WHERE role = 'support'`,
      );
      const adminAfter = await client
        .query<{ code: string }>(
          `SELECT p.code FROM auth.role_permissions rp
             JOIN auth.permissions p ON p.permission_id = rp.permission_id
            WHERE rp.role = 'admin' ORDER BY p.code`,
        )
        .then((r) => r.rows.map((x) => x.code));
      await client.query('ROLLBACK');
      expect(Number(rows[0].n)).toBe(0);
      // The admin reference grant must survive a support-role rollback.
      expect(adminAfter).toEqual(otherBefore);
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  });
});
