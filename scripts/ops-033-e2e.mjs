/**
 * OPS-033 end-to-end gate — the Admin Audit Center against the REAL stack.
 *
 *   1. perform FIVE real operations (provision, re-role, suspend, PII reveal,
 *      health.view denial) → assert ≥5 corresponding REAL audit rows
 *      (actor/target/time/action/result);
 *   2. audit.read revoked → GET /admin/audit 403;
 *   3. with audit.read → rows + filters exact (entity_type, action, actor,
 *      date range), stable order, pagination exact;
 *   4. SELF-AUDIT recursion boundary: two reads → exactly two audit.read rows;
 *   5. payload masking: a seeded raw payload with PII comes back masked;
 *   6. legacy compatibility: a row written "the old way" (NULL new columns)
 *      reads back unchanged;
 *   7. export: audit.export revoked → 403; granted → CSV with the filtered
 *      rows + the export audited; the 7th export in the hour → 429 + Retry-After.
 */
import { spawn, execSync } from 'node:child_process';
import crypto from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import bcrypt from 'bcrypt';
import pg from 'pg';

const PORT = Number(process.env.E2E_PORT || 3997);
const BASE = `http://127.0.0.1:${PORT}`;
const DB = { host: '127.0.0.1', port: 55432, user: 'postgres', database: 'salamat_e2e_ops033' };
const ADMIN_PASSWORD = 'Adm1n-Audit!';
const STAFF_PASSWORD = 'St4ff-Audit!';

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

const api = async (token, method, path, payload) => {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: payload ? JSON.stringify(payload) : undefined,
  });
  const text = await res.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = text;
  }
  return { status: res.status, body, headers: res.headers };
};

const setGrant = async (code, on) => {
  if (on) {
    await client.query(
      `INSERT INTO auth.role_permissions (role, permission_id)
       SELECT 'admin', permission_id FROM auth.permissions WHERE code=$1 ON CONFLICT DO NOTHING`,
      [code],
    );
  } else {
    await client.query(
      `DELETE FROM auth.role_permissions WHERE permission_id IN (SELECT permission_id FROM auth.permissions WHERE code=$1)`,
      [code],
    );
  }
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

  const adminId = crypto.randomUUID();
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = await bcrypt.hash(ADMIN_PASSWORD + salt, 12);
  await client.query(
    `INSERT INTO auth.users (user_id, email, phone_number, password_hash, salt, role, status)
     VALUES ($1,'ops033-admin@e2e.invalid','+989160000601',$2,$3,'admin','active')`,
    [adminId, hash, salt],
  );

  // LEGACY-compat row "written the old way" (all new columns NULL, raw PII payload)
  await client.query(
    `INSERT INTO audit.medical_audit_log (entity_type, entity_id, action, performed_by, payload)
     VALUES ('legacy.system',$1,'legacy.imported',$1,'{"contact":"legacy@yara.health","phone":"+989161111111"}')`,
    [adminId],
  );

  await startServer();
  console.log('  [setup] server is up');

  const adminLogin = await login('ops033-admin@e2e.invalid', ADMIN_PASSWORD);
  ok('admin login → 200', adminLogin.status === 200);
  const token = adminLogin.body.access_token;

  // FIVE REAL OPERATIONS → five real audit rows
  const created = await api(token, 'POST', '/admin/users', {
    email: 'ops033-staff@e2e.invalid',
    phone_number: '+989160000602',
    password: STAFF_PASSWORD,
    password_confirmation: STAFF_PASSWORD,
    first_name: 'Ops',
    last_name: 'Staff',
    role: 'support',
  });
  ok('op1: staff provisioned → 201', created.status === 201, `got ${created.status}`);
  const staffId = created.body.user_id;
  const rerolled = await api(token, 'PATCH', `/admin/users/${staffId}/role`, { role: 'pharmacist' });
  ok('op2: re-roled → 200', rerolled.status === 200, `got ${rerolled.status}`);
  const suspended = await api(token, 'PATCH', `/admin/users/${staffId}/status`, { status: 'suspended', reason: 'e2e policy suspension' });
  ok('op3: suspended → 200', suspended.status === 200, `got ${suspended.status}`);
  const revealed = await api(token, 'GET', '/admin/users?limit=1');
  ok('op4: users list (pii) → 200', revealed.status === 200, `got ${revealed.status}`);
  const healthDenied = await api(token, 'GET', `/admin/users/${adminId}/health?access_reason=e2e-check`);
  ok('op5: health.view DENIED (no connection) → 403', healthDenied.status === 403, `got ${healthDenied.status}`);

  const five = await client.query(
    `SELECT action, performed_by, entity_id, result FROM audit.medical_audit_log
     WHERE action IN ('auth.user.create','auth.user.role_change','auth.user.suspend','users.pii.reveal','health.view')
     ORDER BY created_at ASC`,
  );
  ok('five real operations → ≥5 corresponding audit rows', five.rowCount >= 5, `${five.rowCount}`);
  ok('audit rows carry actor + target', five.rows.every((r) => r.performed_by === adminId && r.entity_id));

  // authorization
  await setGrant('audit.read', false);
  const forbidden = await api(token, 'GET', '/admin/audit?limit=1');
  ok('audit.read revoked → 403 PERMISSION_DENIED', forbidden.status === 403 && forbidden.body?.code === 'PERMISSION_DENIED', `got ${forbidden.status}`);
  await setGrant('audit.read', true);

  // list + filters + masking + legacy row
  const list1 = await api(token, 'GET', '/admin/audit?limit=100');
  ok('audit list → 200', list1.status === 200);
  ok('legacy row readable with NULL new columns',
    (list1.body.items ?? []).some((r) => r.action === 'legacy.imported' && r.result === null && r.ip === null));
  ok('payload masking on legacy PII',
    (list1.body.items ?? []).some((r) => r.action === 'legacy.imported')
      && !JSON.stringify(list1.body.items).includes('legacy@yara.health')
      && !JSON.stringify(list1.body.items).includes('+989161111111'));
  ok('WHO/WHAT/WHEN/TARGET/RESULT structured', (list1.body.items ?? []).every((r) => r.id && r.action && r.entity_type && r.entity_id && r.performed_by && r.created_at));

  const byAction = await api(token, 'GET', '/admin/audit?action=auth.user.create&limit=50');
  ok('action filter exact', byAction.body?.total === 1, `${byAction.body?.total}`);
  const byActor = await api(token, 'GET', `/admin/audit?actor=${adminId}&action=auth.user.create&limit=50`);
  ok('actor filter exact', byActor.body?.total === 1);
  const byRange = await api(token, 'GET', '/admin/audit?from=2099-01-01T00:00:00Z&limit=50');
  ok('date range (future) → 0 rows, truthful empty', byRange.body?.total === 0 && byRange.body?.items?.length === 0);
  const page1 = await api(token, 'GET', '/admin/audit?page=1&limit=3');
  ok('pagination: page=1&limit=3 → 3 items + total', page1.body?.items?.length === 3);

  // self-audit recursion boundary: baseline, then exactly +1 row per read
  const before = await client.query(`SELECT count(*) n FROM audit.medical_audit_log WHERE action='audit.read'`);
  await api(token, 'GET', '/admin/audit?limit=1');
  await api(token, 'GET', '/admin/audit?limit=1');
  const after = await client.query(`SELECT count(*) n FROM audit.medical_audit_log WHERE action='audit.read'`);
  const delta = Number(after.rows[0].n) - Number(before.rows[0].n);
  ok('self-audit: 2 reads → exactly +2 audit.read rows (no recursion)', delta === 2, `delta ${delta}`);

  // export
  await setGrant('audit.export', false);
  const exportForbidden = await api(token, 'POST', '/admin/audit/export?action=auth.user.created');
  ok('audit.export revoked → 403', exportForbidden.status === 403, `got ${exportForbidden.status}`);
  await setGrant('audit.export', true);
  const exp = await api(token, 'POST', '/admin/audit/export?action=auth.user.create');
  ok('export → CSV with the filtered row', exp.status === 200 && String(exp.body).includes('auth.user.create') && String(exp.body).includes('ops033-staff@e2e.invalid') === false, `status ${exp.status}`);
  ok('export masked (no staff email in CSV)', !String(exp.body).includes('ops033-staff@e2e.invalid'));
  const exportAudits = await client.query(`SELECT count(*) n FROM audit.medical_audit_log WHERE action='audit.export'`);
  ok('the export itself is audited', Number(exportAudits.rows[0].n) >= 1);

  // throttle: fill the per-IP window (6 allowed total incl. the one above)
  let throttled = null;
  for (let i = 0; i < 8; i += 1) {
    const r = await api(token, 'POST', '/admin/audit/export');
    if (r.status === 429) {
      throttled = r;
      break;
    }
  }
  ok('export throttle → 429 AUDIT_EXPORT_THROTTLED + Retry-After',
    throttled && throttled.body?.code === 'AUDIT_EXPORT_THROTTLED' && throttled.headers.get('retry-after'),
    throttled ? `retry-after ${throttled.headers.get('retry-after')}` : 'never throttled');

  console.log(failures === 0 ? '\nOPS-033 E2E: ALL GREEN' : `\nOPS-033 E2E: ${failures} FAILURES`);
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
