/**
 * OPS-031 end-to-end gate — the admin users list against the REAL stack.
 *
 * Freshly migrated throwaway DB → compiled server → real HTTP:
 *   1. no users.read (grant revoked) → 403 PERMISSION_DENIED;
 *   2. users.read WITHOUT users.pii.read → masked email/phone, and the full
 *      email appears NOWHERE in the response JSON;
 *   3. users.read + users.pii.read → unmasked, and exactly ONE
 *      users.pii.reveal audit row per request, payload without PII;
 *   4. exact pagination (total/page/limit/slice), stable ordering
 *      (created_at DESC, user_id ASC);
 *   5. role / status / created_from / created_to filters exact;
 *   6. q search finds the seeded row; q longer than 64 chars → 400;
 *   7. masked responses leak no PII; audit payloads leak no PII.
 */
import { spawn, execSync } from 'node:child_process';
import crypto from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import bcrypt from 'bcrypt';
import pg from 'pg';

const PORT = Number(process.env.E2E_PORT || 3997);
const BASE = `http://127.0.0.1:${PORT}`;
const DB = { host: '127.0.0.1', port: 55432, user: 'postgres', database: 'salamat_e2e_ops031' };
const ADMIN_PASSWORD = 'Adm1n-Users!';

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
    env: {
      ...process.env,
      PORT: String(PORT),
      DB_HOST: DB.host,
      DB_PORT: String(DB.port),
      DB_USERNAME: DB.user,
      DB_NAME: DB.database,
      MEDICAL_DATA_KEY: process.env.MEDICAL_DATA_KEY || 'a'.repeat(64),
      JWT_ACCESS_SECRET: process.env.JWT_ACCESS_SECRET || 'e2e-access-secret',
      JWT_REFRESH_SECRET: process.env.JWT_REFRESH_SECRET || 'e2e-refresh-secret',
      REDIS_HOST: process.env.REDIS_HOST || '127.0.0.1',
    },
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

const mkUser = async (email, phone, role, status, createdAt, password) => {
  const id = crypto.randomUUID();
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = await bcrypt.hash((password ?? 'Xx-' + crypto.randomUUID()) + salt, 12);
  await client.query(
    `INSERT INTO auth.users (user_id, email, phone_number, password_hash, salt, role, status, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,COALESCE($8::timestamptz, now()))`,
    [id, email, phone, hash, salt, role, status, createdAt ?? null],
  );
  return id;
};

async function main() {
  execSync(`psql -h ${DB.host} -p ${DB.port} -U ${DB.user} -d postgres -c "DROP DATABASE IF EXISTS ${DB.database}"`, { stdio: 'ignore' });
  execSync(`psql -h ${DB.host} -p ${DB.port} -U ${DB.user} -d postgres -c "CREATE DATABASE ${DB.database}"`, { stdio: 'ignore' });
  execSync('npm run migration:run', {
    stdio: 'ignore',
    env: { ...process.env, DB_HOST: DB.host, DB_PORT: String(DB.port), DB_USERNAME: DB.user, DB_NAME: DB.database },
  });

  client = new pg.Client({ host: DB.host, port: DB.port, user: DB.user, database: DB.database });
  await client.connect();

  const adminId = await mkUser('ops031-admin@e2e.invalid', '+989140000401', 'admin', 'active', null, ADMIN_PASSWORD);
  // deterministic roster
  await mkUser('ops031-p1@e2e.invalid', '+989140000402', 'patient', 'active', '2026-03-01T10:00:00Z');
  await mkUser('ops031-p2@e2e.invalid', '+989140000403', 'patient', 'suspended', '2026-03-02T10:00:00Z');
  await mkUser('ops031-p3@e2e.invalid', '+989140000404', 'patient', 'active', '2026-03-03T10:00:00Z');
  await mkUser('ops031-doc@e2e.invalid', '+989140000405', 'doctor', 'active', '2026-03-04T10:00:00Z');
  await mkUser('ops031-sup@e2e.invalid', '+989140000406', 'support', 'active', '2026-03-05T10:00:00Z');

  await startServer();
  console.log('  [setup] server is up');

  const adminLogin = await login('ops031-admin@e2e.invalid', ADMIN_PASSWORD);
  ok('admin login → 200', adminLogin.status === 200);
  const adminToken = adminLogin.body.access_token;

  // 1 — without users.read → 403
  await client.query(`DELETE FROM auth.role_permissions WHERE permission_id IN (SELECT permission_id FROM auth.permissions WHERE code='users.read')`);
  const noRead = await api(adminToken, '/admin/overview?page=1');
  const noList = await api(adminToken, '/admin/users?page=1');
  ok('users.read revoked → GET /admin/users 403 PERMISSION_DENIED', noList.status === 403 && noList.body?.code === 'PERMISSION_DENIED', `got ${noList.status}`);
  await client.query(`INSERT INTO auth.role_permissions (role, permission_id) SELECT 'admin', permission_id FROM auth.permissions WHERE code='users.read' ON CONFLICT DO NOTHING`);

  // 2 — users.pii.read revoked → masked
  await client.query(`DELETE FROM auth.role_permissions WHERE permission_id IN (SELECT permission_id FROM auth.permissions WHERE code='users.pii.read')`);
  const masked = await api(adminToken, '/admin/users?page=1&limit=50');
  ok('without users.pii.read → 200', masked.status === 200, `got ${masked.status}`);
  ok('masked response: total == 6', masked.body?.total === 6, `${masked.body?.total}`);
  const maskedAdmin = (masked.body?.users ?? []).find((u) => u.role === 'admin');
  ok('email masked (l***@d***)', maskedAdmin?.email === 'o***@e***', `${maskedAdmin?.email}`);
  ok('phone masked (+989***01)', maskedAdmin?.phone_number === '+989***01', `${maskedAdmin?.phone_number}`);
  ok('full email appears NOWHERE in masked JSON', !JSON.stringify(masked.body).includes('ops031-admin@e2e.invalid'));

  // 3 — pii granted → unmasked + one audited reveal
  await client.query(`INSERT INTO auth.role_permissions (role, permission_id) SELECT 'admin', permission_id FROM auth.permissions WHERE code='users.pii.read' ON CONFLICT DO NOTHING`);
  const revealed = await api(adminToken, '/admin/users?page=1&limit=50&q=ops031-p1');
  ok('with users.pii.read → unmasked email', revealed.body?.users?.[0]?.email === 'ops031-p1@e2e.invalid', `${revealed.body?.users?.[0]?.email}`);
  ok('q search matched exactly 1 row', revealed.body?.total === 1, `${revealed.body?.total}`);
  const revealAudits = await client.query(
    `SELECT payload FROM audit.medical_audit_log WHERE action='users.pii.reveal' ORDER BY created_at DESC LIMIT 3`,
  );
  ok('users.pii.reveal audit row written for the one unmasked request', revealAudits.rowCount === 1, `${revealAudits.rowCount}`);
  ok('no PII in any reveal audit payload', !JSON.stringify(revealAudits.rows).includes('ops031-'));
  const maskedAuditCount = await client.query(
    `SELECT count(*) n FROM audit.medical_audit_log WHERE action='users.pii.reveal' AND payload->>'q_present' = 'false'`,
  );
  ok('masked (no-pii) request wrote NO reveal audit', Number(maskedAuditCount.rows[0].n) === 0, `${maskedAuditCount.rows[0].n}`);

  // 4 — exact pagination + stable ordering
  const page1 = await api(adminToken, '/admin/users?page=1&limit=3');
  const page2 = await api(adminToken, '/admin/users?page=2&limit=3');
  ok('page=1 limit=3 → 3 rows, total 6', page1.body?.users?.length === 3 && page1.body?.total === 6);
  ok('page=2 limit=3 → 3 rows', page2.body?.users?.length === 3);
  const ids1 = page1.body.users.map((u) => u.user_id);
  const ids2 = page2.body.users.map((u) => u.user_id);
  ok('pages are disjoint', ids1.every((id) => !ids2.includes(id)));
  const allTimes = [...page1.body.users, ...page2.body.users].map((u) => u.created_at);
  const sortedDesc = [...allTimes].sort((a, b) => new Date(b) - new Date(a));
  ok('stable ordering created_at DESC across pages', JSON.stringify(allTimes) === JSON.stringify(sortedDesc));

  // 5 — filters
  const byRole = await api(adminToken, '/admin/users?role=patient&limit=50');
  ok('role filter exact', byRole.body?.total === 3 && byRole.body.users.every((u) => u.role === 'patient'));
  const byStatus = await api(adminToken, '/admin/users?status=suspended&limit=50');
  ok('status filter exact', byStatus.body?.total === 1 && byStatus.body.users[0].status === 'suspended');
  const byDate = await api(adminToken, '/admin/users?created_from=2026-03-02T00:00:00Z&created_to=2026-03-03T00:00:00Z&limit=50');
  // inclusive range: 03-02T10:00 and 03-03T10:00 > 03-03T00:00 → only 03-02 inside
  ok('date range inclusive semantics', byDate.body?.total === 1, `${byDate.body?.total}`);

  // 6 — q validation
  const longQ = await api(adminToken, `/admin/users?q=${'x'.repeat(65)}`);
  ok('q > 64 chars → 400', longQ.status === 400, `got ${longQ.status}`);
  const qPhone = await api(adminToken, '/admin/users?q=%2B989140000405');
  ok('q matches by phone', qPhone.body?.total === 1, `${qPhone.body?.total}`);

  console.log(failures === 0 ? '\nOPS-031 E2E: ALL GREEN' : `\nOPS-031 E2E: ${failures} FAILURES`);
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
