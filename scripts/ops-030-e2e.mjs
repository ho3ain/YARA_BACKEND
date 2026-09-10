/**
 * OPS-030 end-to-end gate — the admin overview against the REAL stack.
 *
 * Freshly migrated throwaway DB → compiled server → real HTTP:
 *   1. unauthenticated → 401;
 *   2. admin WITHOUT `admin.overview.read` (grant temporarily removed) → 403
 *      PERMISSION_DENIED — the role alone is never sufficient;
 *   3. pharmacist → 403 (no grant);
 *   4. admin → 200 and EVERY KPI equals the SQL-equivalent count computed
 *      independently over the same seeded rows (no fabricated number);
 *   5. explicit [from, to] range is honoured (inclusive) — the seeded
 *      in-range account is counted, the out-of-range one is not;
 *   6. inverted range → 400;
 *   7. EXPLAIN ANALYZE of the two user aggregates is printed for the report.
 */
import { spawn, execSync } from 'node:child_process';
import crypto from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import bcrypt from 'bcrypt';
import pg from 'pg';

const PORT = Number(process.env.E2E_PORT || 3997);
const BASE = `http://127.0.0.1:${PORT}`;
const DB = { host: '127.0.0.1', port: 55432, user: 'postgres', database: 'salamat_e2e_ops030' };
const ADMIN_PASSWORD = 'Adm1n-Overview!';
const PHARM_PASSWORD = 'Pharm-Overview!';

let client;
let server;
let failures = 0;

const ok = (step, cond, detail = '') => {
  const mark = cond ? 'PASS' : 'FAIL';
  if (!cond) failures += 1;
  console.log(`  [${mark}] ${step}${detail ? ` — ${detail}` : ''}`);
  return cond;
};

async function startServer() {
  server = spawn('node', ['dist/src/main.js'], {
    cwd: process.cwd(),
    env: { ...process.env, PORT: String(PORT), DB_HOST: DB.host, DB_PORT: String(DB.port), DB_USERNAME: DB.user, DB_NAME: DB.database, MEDICAL_DATA_KEY: process.env.MEDICAL_DATA_KEY || 'a'.repeat(64), JWT_ACCESS_SECRET: process.env.JWT_ACCESS_SECRET || 'e2e-access-secret', JWT_REFRESH_SECRET: process.env.JWT_REFRESH_SECRET || 'e2e-refresh-secret', REDIS_HOST: process.env.REDIS_HOST || '127.0.0.1' },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  server.stderr.on('data', (d) => process.stderr.write(`    [srv-err] ${d}`));
  for (let i = 0; i < 60; i += 1) {
    try {
      const res = await fetch(`${BASE}/auth/me`);
      if (res.status === 401 || res.status === 200) return;
    } catch {
      /* not up yet */
    }
    await sleep(500);
  }
  throw new Error('server did not become ready');
}

async function login(email, password) {
  const res = await fetch(`${BASE}/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}

async function api(token, path) {
  const res = await fetch(`${BASE}${path}`, {
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}

async function main() {
  // 0 — fresh throwaway DB with all migrations.
  execSync(`psql -h ${DB.host} -p ${DB.port} -U ${DB.user} -d postgres -c "DROP DATABASE IF EXISTS ${DB.database}"`, { stdio: 'ignore' });
  execSync(`psql -h ${DB.host} -p ${DB.port} -U ${DB.user} -d postgres -c "CREATE DATABASE ${DB.database}"`, { stdio: 'ignore' });
  execSync('npm run migration:run', {
    stdio: 'inherit',
    env: { ...process.env, DB_HOST: DB.host, DB_PORT: String(DB.port), DB_USERNAME: DB.user, DB_NAME: DB.database },
  });

  client = new pg.Client({ host: DB.host, port: DB.port, user: DB.user, database: DB.database });
  await client.connect();

  // 1 — deterministic seeds (small, explicit, every row known).
  const mkUser = async (email, phone, role, status, createdAt, password) => {
    const id = crypto.randomUUID();
    const salt = crypto.randomBytes(16).toString('hex');
    // canonical digest: bcrypt(password + salt, 12) — what verifyPassword reads.
    const hash = await bcrypt.hash((password ?? 'Xx-' + crypto.randomUUID()) + salt, 12);
    await client.query(
      `INSERT INTO auth.users (user_id, email, phone_number, password_hash, salt, role, status, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,COALESCE($8::timestamptz, now()))`,
      [id, email, phone, hash, salt, role, status, createdAt ?? null],
    );
    return id;
  };

  const adminId = await mkUser('ops030-admin@e2e.invalid', '+989130000301', 'admin', 'active', null, ADMIN_PASSWORD);
  await mkUser('ops030-pharm@e2e.invalid', '+989130000302', 'pharmacist', 'active', null, PHARM_PASSWORD);
  await mkUser('ops030-inrange@e2e.invalid', '+989130000303', 'patient', 'active', '2026-01-01T12:00:00Z');
  await mkUser('ops030-outside@e2e.invalid', '+989130000304', 'patient', 'active', '2025-06-01T12:00:00Z');
  await mkUser('ops030-susp@e2e.invalid', '+989130000305', 'patient', 'suspended');

  // content: 2 PUBLISHED, 1 SCHEDULED, 1 DRAFT
  for (const [i, status] of ['PUBLISHED', 'PUBLISHED', 'SCHEDULED', 'DRAFT'].entries()) {
    await client.query(
      `INSERT INTO content.content_article (slug, title, summary, body, status)
       VALUES ($1,$2,$3,$4,$5)`,
      [`ops030-${i}`, `t${i}`, 's', 'b', status],
    );
  }

  // pharmacies: 2 active (one APPROVED, one PENDING), 1 inactive — each owned
  // by a real pharmacist row (owner_pharmacist_id is NOT NULL + FK).
  const pharmacies = [];
  for (const [i, [active, ver]] of [[true, 'APPROVED'], [true, 'PENDING'], [false, 'PENDING']].entries()) {
    const ownerUid = await mkUser(`ops030-owner-${i}@e2e.invalid`, `+98913000031${i}`, 'pharmacist', 'active');
    const ownerPid = crypto.randomUUID();
    await client.query(
      `INSERT INTO user_profiles.pharmacists (pharmacist_id, user_id, first_name, last_name, license_number)
       VALUES ($1,$2,'O','W','PR-OPS030-${i}')`,
      [ownerPid, ownerUid],
    );
    const id = crypto.randomUUID();
    pharmacies.push(id);
    await client.query(
      `INSERT INTO pharmacy.pharmacies (pharmacy_id, owner_pharmacist_id, name, license_number, is_active, verification_status)
       VALUES ($1,$2,$3,$4,$5,$6)`,
      [id, ownerPid, `ops030-pharmacy-${i}`, `PH-OPS030-${i}`, active, ver],
    );
  }

  // doctors: 1 APPROVED with active account, 1 PENDING
  const docA = await mkUser('ops030-doc-a@e2e.invalid', '+989130000306', 'doctor', 'active');
  const docB = await mkUser('ops030-doc-b@e2e.invalid', '+989130000307', 'doctor', 'active');
  await client.query(
    `INSERT INTO user_profiles.doctors (doctor_id, user_id, first_name, last_name, license_number, verification_status)
     VALUES ($1,$2,'A','A','MD-030-A','APPROVED')`,
    [crypto.randomUUID(), docA],
  );
  await client.query(
    `INSERT INTO user_profiles.doctors (doctor_id, user_id, first_name, last_name, license_number, verification_status)
     VALUES ($1,$2,'B','B','MD-030-B','PENDING')`,
    [crypto.randomUUID(), docB],
  );

  // refills: real FK chain medication → patient → patient_medication → refill
  const patientId = crypto.randomUUID();
  await client.query(
    `INSERT INTO user_profiles.patients (patient_id, first_name, last_name) VALUES ($1,'P','P')`,
    [patientId],
  );
  for (const [i, status] of ['PENDING', 'PENDING', 'APPROVED'].entries()) {
    const pm = crypto.randomUUID();
    const medI = crypto.randomUUID();
    // DISTINCT medication per row: UNIQUE(patient_id, medication_id) WHERE is_active.
    await client.query(`INSERT INTO medication.medications (medication_id, name) VALUES ($1,$2)`, [medI, `ops030-med-${i}`]);
    await client.query(
      `INSERT INTO medication.patient_medications (patient_medication_id, patient_id, medication_id) VALUES ($1,$2,$3)`,
      [pm, patientId, medI],
    );
    await client.query(
      `INSERT INTO pharmacy.refill_requests (patient_id, patient_medication_id, status) VALUES ($1,$2,$3)`,
      [patientId, pm, status],
    );
  }

  // 2 — server up.
  await startServer();
  console.log('  [setup] server is up');

  const adminLogin = await login('ops030-admin@e2e.invalid', ADMIN_PASSWORD);
  ok('admin login → 200', adminLogin.status === 200);
  const adminToken = adminLogin.body.access_token;

  // 3 — authorization matrix.
  const noToken = await api(null, '/admin/overview');
  ok('no token → 401', noToken.status === 401, `got ${noToken.status}`);

  const pharmLogin = await login('ops030-pharm@e2e.invalid', PHARM_PASSWORD);
  const pharmRes = pharmLogin.status === 200 ? await api(pharmLogin.body.access_token, '/admin/overview') : { status: pharmLogin.status };
  ok('pharmacist (no grant) → 403 PERMISSION_DENIED', pharmRes.status === 403 && pharmRes.body?.code === 'PERMISSION_DENIED', `got ${pharmRes.status}`);

  // Role alone is not enough: revoke the grant from the admin ROLE → admin 403.
  await client.query(`DELETE FROM auth.role_permissions WHERE permission_id IN (SELECT permission_id FROM auth.permissions WHERE code='admin.overview.read')`);
  const revoked = await api(adminToken, '/admin/overview');
  ok('admin with grant revoked → 403 PERMISSION_DENIED (role alone insufficient)', revoked.status === 403 && revoked.body?.code === 'PERMISSION_DENIED', `got ${revoked.status}`);
  await client.query(`INSERT INTO auth.role_permissions (role, permission_id) SELECT 'admin', permission_id FROM auth.permissions WHERE code='admin.overview.read' ON CONFLICT DO NOTHING`);

  // 4 — KPIs == SQL-equivalent counts (computed independently here).
  const one = async (sql) => Number((await client.query(sql)).rows[0].n);
  const expected = {
    usersTotal: await one(`SELECT count(*) n FROM auth.users`),
    usersActive: await one(`SELECT count(*) n FROM auth.users WHERE status='active'`),
    contentPublished: await one(`SELECT count(*) n FROM content.content_article WHERE status='PUBLISHED'`),
    contentScheduled: await one(`SELECT count(*) n FROM content.content_article WHERE status='SCHEDULED'`),
    refillsPending: await one(`SELECT count(*) n FROM pharmacy.refill_requests WHERE status='PENDING'`),
    pharmaciesActive: await one(`SELECT count(*) n FROM pharmacy.pharmacies WHERE is_active`),
    doctorsActive: await one(`SELECT count(*) n FROM user_profiles.doctors d JOIN auth.users u ON u.user_id=d.user_id WHERE d.verification_status='APPROVED' AND u.status='active'`),
    alertsPending: await one(`SELECT (SELECT count(*) FROM user_profiles.doctors WHERE verification_status='PENDING') + (SELECT count(*) FROM pharmacy.pharmacies WHERE verification_status='PENDING') n`),
  };

  const res = await api(adminToken, '/admin/overview');
  ok('admin → 200', res.status === 200, `got ${res.status}`);
  const k = res.body ?? {};
  ok('users.total == SQL count', k.users?.total === expected.usersTotal, `${k.users?.total} vs ${expected.usersTotal}`);
  ok('users.active == SQL count', k.users?.active === expected.usersActive, `${k.users?.active} vs ${expected.usersActive}`);
  ok('content.published == SQL count', k.content?.published === expected.contentPublished, `${k.content?.published} vs ${expected.contentPublished}`);
  ok('content.scheduled == SQL count', k.content?.scheduled === expected.contentScheduled, `${k.content?.scheduled} vs ${expected.contentScheduled}`);
  ok('refills.pending == SQL count', k.refills?.pending === expected.refillsPending, `${k.refills?.pending} vs ${expected.refillsPending}`);
  ok('pharmacies.active == SQL count (is_active)', k.pharmacies?.active === expected.pharmaciesActive, `${k.pharmacies?.active} vs ${expected.pharmaciesActive}`);
  ok('doctors.active == SQL count (APPROVED + active account — OPS-013 real source)', k.doctors?.active === expected.doctorsActive, `${k.doctors?.active} vs ${expected.doctorsActive}`);
  ok('alerts.pending_verifications == SQL count', k.alerts?.pending_verifications === expected.alertsPending, `${k.alerts?.pending_verifications} vs ${expected.alertsPending}`);
  ok('default range reported explicitly', typeof k.users?.range?.from === 'string' && typeof k.users?.range?.to === 'string');

  // 5 — explicit inclusive range.
  const ranged = await api(adminToken, '/admin/overview?from=2026-01-01T00:00:00Z&to=2026-01-02T00:00:00Z');
  ok('explicit range: new_in_range == SQL count', ranged.body?.users?.new_in_range === 1, `${ranged.body?.users?.new_in_range}`);
  ok('explicit range echoed', ranged.body?.users?.range?.from === '2026-01-01T00:00:00.000Z');

  const inverted = await api(adminToken, '/admin/overview?from=2026-09-10T00:00:00Z&to=2026-01-01T00:00:00Z');
  ok('inverted range → 400', inverted.status === 400, `got ${inverted.status}`);

  // 6 — EXPLAIN of the aggregates (recorded in the report).
  for (const [label, sql] of [
    ['users.total', `EXPLAIN (ANALYZE, BUFFERS) SELECT count(*) FROM auth.users`],
    ['users.new_in_range', `EXPLAIN (ANALYZE, BUFFERS) SELECT count(*) FROM auth.users WHERE created_at >= '2026-01-01T00:00:00Z' AND created_at <= '2026-01-02T00:00:00Z'`],
    ['doctors.active', `EXPLAIN (ANALYZE) SELECT count(*) FROM user_profiles.doctors d JOIN auth.users u ON u.user_id=d.user_id WHERE d.verification_status='APPROVED' AND u.status='active'`],
  ]) {
    const plan = await client.query(sql);
    console.log(`  [explain] ${label}: ${plan.rows.map((r) => Object.values(r)[0]).join(' | ').slice(0, 240)}`);
  }

  console.log(failures === 0 ? '\nOPS-030 E2E: ALL GREEN' : `\nOPS-030 E2E: ${failures} FAILURES`);
  process.exitCode = failures === 0 ? 0 : 1;
}

main()
  .catch((err) => {
    console.error('E2E crashed:', err);
    process.exitCode = 1;
  })
  .finally(async () => {
    try {
      if (server) server.kill('SIGTERM');
      if (client) {
        await client.end().catch(() => undefined);
        execSync(`psql -h ${DB.host} -p ${DB.port} -U ${DB.user} -d postgres -c "DROP DATABASE IF EXISTS ${DB.database}"`, { stdio: 'ignore' });
      }
    } catch {
      /* cleanup best-effort */
    }
  });
