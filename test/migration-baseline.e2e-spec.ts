import { spawn } from 'child_process';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as http from 'http';
import * as path from 'path';

import { DataSource } from 'typeorm';

import dataSource from '../src/data-source';

/**
 * OPS-001 (DBMIG-002 closure) — the migration-chain baseline gate.
 *
 * Proves, in order, against the FRESH database named by DB_NAME:
 *   1. the database is genuinely empty (the test refuses a populated one —
 *      this is a baseline gate, not a migration applier for dev);
 *   2. the whole chain executes (InitBaseline → Bootstrap → SchemaBaseline →
 *      … → CreateHealthConnections = 15 migrations);
 *   3. the produced schema is the platform schema: the 18 schemas, the key
 *      tables of three modules, and exactly 15 recorded chain rows;
 *   4. the chain is idempotent — a second run executes nothing;
 *   5. the REAL application process (`node dist/src/main.js`, the production
 *      bootstrap, `DB_SYNCHRONIZE=false`) boots on the migration-built schema
 *      and `/auth/login` answers through the real validation stack.
 *
 * Why the boot check spawns the real process instead of `Test.createTestingModule`:
 *   under the jest module registry, the AppModule graph resolves `pg` to an
 *   empty module (PlatformTools.load('pg') returns undefined only inside that
 *   graph), which is a pre-existing e2e-tooling limitation of this repo, not a
 *   product behavior. The compiled bootstrap is the same thing production runs,
 *   so the gate checks the stronger, real path.
 *
 * Requirements (all env-driven, nothing hard-coded):
 *   DB_HOST/DB_PORT/DB_USERNAME/DB_PASSWORD/DB_NAME — an EMPTY database;
 *   REDIS_HOST — reachable Redis (the app registers BullMQ workers);
 *   a prior `npm run build` (dist/src/main.js).
 *
 * Without DB env the suite reports BLOCKED_ENVIRONMENT and skips — the same
 * convention as the other DB-backed e2e suites in this repo.
 */
const DB_READY = Boolean(process.env.DB_HOST && process.env.DB_NAME);
const DIST_MAIN = path.join(__dirname, '..', 'dist', 'src', 'main.js');
const describeDb = DB_READY ? describe : describe.skip;

if (!DB_READY) {
  // eslint-disable-next-line no-console
  console.warn(
    'BLOCKED_ENVIRONMENT: migration-baseline e2e did not run — DB_HOST/DB_NAME are not set. ' +
      'Create an EMPTY database and run with DB_* env; see the file header.',
  );
}

const EXPECTED_SCHEMAS = [
  'activity',
  'audit',
  'auth',
  'communication',
  'content',
  'health',
  'measurement',
  'medication',
  'notification',
  'pharmacy',
  'prescription',
  'progress',
  'reminder',
  'routine',
  'symptom',
  'tracking',
  'user_profiles',
  'public',
];
const EXPECTED_MIGRATIONS = 15;

/** Boots the compiled app on a random secret set; resolves with the HTTP status of POST /auth/login. */
function bootAndProbeAuth(
  port: number,
  dbEnv: NodeJS.ProcessEnv,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const child = spawn(
    process.execPath,
    [DIST_MAIN],
    {
      env: {
        ...process.env,
        ...dbEnv,
        PORT: String(port),
        DB_SYNCHRONIZE: 'false',
        // Runtime-generated CI-grade secrets — never committed, never reused.
        MEDICAL_DATA_KEY: crypto.randomBytes(32).toString('hex'),
        JWT_ACCESS_SECRET: crypto.randomBytes(48).toString('hex'),
        JWT_REFRESH_SECRET: crypto.randomBytes(48).toString('hex'),
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  let stderr = '';
  child.stderr.on('data', (d) => (stderr += String(d)));

  const deadline = Date.now() + 90_000;
  const attempt = (): Promise<{ status: number; body: Record<string, unknown> }> =>
    new Promise((resolve, reject) => {
      const req = http.request(
        { host: '127.0.0.1', port, path: '/auth/login', method: 'POST', headers: { 'Content-Type': 'application/json' }, timeout: 4000 },
        (res) => {
          let raw = '';
          res.on('data', (c) => (raw += String(c)));
          res.on('end', () => {
            let body: Record<string, unknown> = {};
            try {
              body = JSON.parse(raw);
            } catch {
              body = {};
            }
            resolve({ status: res.statusCode ?? 0, body });
          });
        },
      );
      req.on('error', reject);
      req.on('timeout', () => {
        req.destroy(new Error('timeout'));
      });
      req.end(JSON.stringify({ email: 'not-an-email', password: 'x' }));
    });

  return (async () => {
    let last: { status: number; body: Record<string, unknown> } | undefined;
    while (Date.now() < deadline) {
      try {
        last = await attempt();
        if (last.status > 0) break;
      } catch {
        // app not listening yet
      }
      await new Promise((r) => setTimeout(r, 1000));
    }
    child.kill('SIGTERM');
    if (!last || last.status === 0) {
      throw new Error(
        `app did not answer on :${port} within 90s. stderr tail: ${stderr.slice(-600)}`,
      );
    }
    return last;
  })();
}

describeDb('OPS-001 migration baseline (e2e)', () => {
  const BOOT_PORT = Number(process.env.E2E_BOOT_PORT) || 4321;

  beforeAll(async () => {
    await dataSource.initialize();
  });

  afterAll(async () => {
    if (dataSource.isInitialized) await dataSource.destroy();
  });

  it('refuses a non-empty database (baseline must start from zero)', async () => {
    const rows = await dataSource.query(`
      SELECT count(*)::int AS n
      FROM information_schema.tables
      WHERE table_schema NOT IN ('pg_catalog', 'information_schema')
        AND NOT (table_schema = 'public' AND table_name = 'typeorm_migrations')
    `);
    expect(rows[0].n).toBe(0);
  });

  it('runs the whole migration chain on the empty database', async () => {
    const executed = await dataSource.runMigrations();
    expect(executed.length).toBe(EXPECTED_MIGRATIONS);
  });

  it('produces the platform schema (18 schemas + key tables + chain record)', async () => {
    const schemas = await dataSource.query(
      'SELECT schema_name FROM information_schema.schemata WHERE schema_name = ANY($1)',
      [EXPECTED_SCHEMAS],
    );
    expect(schemas.length).toBe(EXPECTED_SCHEMAS.length);

    for (const [schema, table] of [
      ['auth', 'users'],
      ['medication', 'patient_medications'],
      ['communication', 'chat_messages'],
    ] as const) {
      const rows = await dataSource.query(
        `SELECT count(*)::int AS n FROM information_schema.tables
         WHERE table_schema = $1 AND table_name = $2`,
        [schema, table],
      );
      expect(rows[0].n).toBe(1);
    }

    const applied = await dataSource.query(
      'SELECT count(*)::int AS n FROM typeorm_migrations',
    );
    expect(applied[0].n).toBe(EXPECTED_MIGRATIONS);

    const last = await dataSource.query(
      'SELECT name FROM typeorm_migrations ORDER BY timestamp DESC LIMIT 1',
    );
    expect(last[0].name).toBe('CreateHealthConnections1789000000004');
  });

  it('is idempotent — a second run executes nothing', async () => {
    const executed = await dataSource.runMigrations();
    expect(executed.length).toBe(0);
  });

  it('boots the real app process on the migration-built schema (DB_SYNCHRONIZE=false)', async () => {
    if (!fs.existsSync(DIST_MAIN)) {
      throw new Error(
        `BLOCKED_BUILD: ${DIST_MAIN} not found — run "npm run build" before this gate`,
      );
    }
    const { status, body } = await bootAndProbeAuth(BOOT_PORT, {
      DB_HOST: process.env.DB_HOST,
      DB_PORT: process.env.DB_PORT,
      DB_USERNAME: process.env.DB_USERNAME,
      DB_PASSWORD: process.env.DB_PASSWORD,
      DB_NAME: process.env.DB_NAME,
      REDIS_HOST: process.env.REDIS_HOST ?? '127.0.0.1',
    });
    // The login surface must answer through the real validation stack — a
    // malformed login is rejected by validation (400), never a 500 and never
    // an unreachable route. This is the "the DB-backed app boots" promise.
    expect([400, 401]).toContain(status);
    expect(String(body.code)).toBe('BAD_REQUEST');
  });
});
