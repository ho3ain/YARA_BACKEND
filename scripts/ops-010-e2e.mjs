/**
 * OPS-010 end-to-end gate — staff account provisioning against the REAL stack.
 *
 * This is verification tooling, not application code. It runs the compiled
 * server (dist/src/main.js) against a freshly migrated throwaway database and
 * drives the OPS-010 acceptance chain over real HTTP:
 *
 *   1.  anonymous /admin/users            → 401 (guard present)
 *   2.  self-registered patient on /admin/users → 403 (non-admin denied)
 *   3.  admin creates a support agent     → 201
 *   4.  agent logs in                     → 200
 *   5.  agent calls /admin/users          → 403
 *   6.  admin changes the agent's role    → 200 (pharmacist)
 *   7.  audit rows: one auth.user.create + one auth.user.role_change with
 *       before→after payloads
 *   8.  admin suspends the agent          → 200
 *   9.  agent login after suspension      → 401
 *   10. self-lockout: admin re-roles self → 403
 *
 * The ONLY fixture is the bootstrap admin in step 0 below, inserted with the
 * canonical bcrypt(password+salt) digest the login path reads. A first admin
 * cannot be provisioned through the API by definition (the API needs an
 * admin); this fixture exists solely inside this throwaway-DB harness — it is
 * not a migration, not a seed file, and never touches any real database.
 *
 * Env: the same DB_ / PORT variables the server reads. Exits 0 only if every step passes.
 */
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import bcrypt from 'bcrypt';
import pg from 'pg';

const PORT = Number(process.env.E2E_PORT || 3999);
const BASE = `http://127.0.0.1:${PORT}`;
const ADMIN_PASSWORD = 'Adm1n-Bootstrap!';
const AGENT_PASSWORD = 'Ag3nt-Invited!';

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
    env: process.env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout.on('data', (d) => process.stdout.write(`    [srv] ${d}`));
  server.stderr.on('data', (d) => process.stderr.write(`    [srv-err] ${d}`));

  for (let i = 0; i < 40; i += 1) {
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
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
}

async function api(token, method, path, payload) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: payload ? JSON.stringify(payload) : undefined,
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
}

async function main() {
  client = new pg.Client({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT),
    user: process.env.DB_USERNAME,
    password: process.env.DB_PASSWORD || undefined,
    database: process.env.DB_NAME,
  });
  await client.connect();

  // ---- Step 0: bootstrap admin fixture (throwaway DB only — see header) ----
  const adminId = crypto.randomUUID();
  const adminSalt = crypto.randomBytes(16).toString('hex');
  const adminHash = await bcrypt.hash(ADMIN_PASSWORD + adminSalt, 12);
  await client.query(
    `INSERT INTO auth.users (user_id, email, phone_number, password_hash, salt, role, status)
     VALUES ($1, $2, $3, $4, $5, 'admin', 'active')`,
    [adminId, 'ops010-admin@e2e.invalid', '+989120000000', adminHash, adminSalt],
  );
  console.log('  [setup] bootstrap admin fixture inserted (throwaway DB)');

  await startServer();
  console.log('  [setup] server is up');

  const auditCount = async () => {
    const r = await client.query(
      `SELECT count(*)::int AS n, jsonb_object_agg(DISTINCT action, action) AS actions
         FROM audit.medical_audit_log WHERE action LIKE 'auth.user.%'`,
    );
    return r.rows[0];
  };

  // 1 — anonymous denied
  const anon = await api(null, 'GET', '/admin/users');
  ok('anonymous GET /admin/users → 401', anon.status === 401, `got ${anon.status}`);

  // 2 — self-registered patient denied
  const reg = await api(null, 'POST', '/auth/register/patient', {
    email: 'ops010-patient@e2e.invalid',
    phone_number: '+989120000002',
    password: 'Pat1ent-Pass!',
  });
  ok('patient self-registration → 201', reg.status === 201, `got ${reg.status}`);
  const patientLogin = await login('ops010-patient@e2e.invalid', 'Pat1ent-Pass!');
  ok('patient login → 200', patientLogin.status === 200, `got ${patientLogin.status}`);
  const patientHit = await api(patientLogin.body.access_token, 'GET', '/admin/users');
  ok('patient GET /admin/users → 403', patientHit.status === 403, `got ${patientHit.status}`);

  // 3 — admin creates a support agent
  const adminLogin = await login('ops010-admin@e2e.invalid', ADMIN_PASSWORD);
  ok('admin login → 200', adminLogin.status === 200, `got ${adminLogin.status}`);
  const adminToken = adminLogin.body.access_token;
  const created = await api(adminToken, 'POST', '/admin/users', {
    email: 'ops010-agent@e2e.invalid',
    phone_number: '+989120000003',
    password: AGENT_PASSWORD,
    password_confirmation: AGENT_PASSWORD,
    first_name: 'Ops',
    last_name: 'Staff',
    role: 'support',
  });
  ok('admin POST /admin/users (support agent) → 201', created.status === 201, `got ${created.status}`);
  const agentId = created.body.user_id;
  ok('response carries invited_by + must_change_password and NO credentials',
    created.body.invited_by === adminId && created.body.must_change_password === true &&
      created.body.password_hash === undefined && created.body.salt === undefined);

  // 4 — the agent can log in
  const agentLogin = await login('ops010-agent@e2e.invalid', AGENT_PASSWORD);
  ok('agent login → 200', agentLogin.status === 200, `got ${agentLogin.status}`);

  // 5 — the agent cannot use the admin surface
  const agentHit = await api(agentLogin.body.access_token, 'GET', '/admin/users');
  ok('agent GET /admin/users → 403', agentHit.status === 403, `got ${agentHit.status}`);

  // 6 — role change audited before→after
  const roleChange = await api(adminToken, 'PATCH', `/admin/users/${agentId}/role`, {
    role: 'pharmacist',
  });
  ok('admin role change → 200 (pharmacist)', roleChange.status === 200 && roleChange.body.role === 'pharmacist', `got ${roleChange.status}`);

  // 7 — audit rows: exactly one create + one role_change with truthful payloads
  const afterRole = await auditCount();
  const createRows = await client.query(
    `SELECT payload FROM audit.medical_audit_log WHERE action='auth.user.create'`,
  );
  const roleRows = await client.query(
    `SELECT payload FROM audit.medical_audit_log WHERE action='auth.user.role_change'`,
  );
  ok('audit: exactly one auth.user.create', createRows.rowCount === 1, `got ${createRows.rowCount}`);
  ok('audit: exactly one auth.user.role_change with from→to',
    roleRows.rowCount === 1 &&
      roleRows.rows[0].payload.from === 'support' &&
      roleRows.rows[0].payload.to === 'pharmacist');
  ok('audit: create payload records the invite truthfully',
    createRows.rows[0].payload.invited_by === adminId);
  ok('audit: no password material anywhere', !JSON.stringify(createRows.rows).includes(AGENT_PASSWORD));

  // 8 — suspension
  const suspend = await api(adminToken, 'PATCH', `/admin/users/${agentId}/status`, {
    status: 'suspended',
    reason: 'e2e policy suspension',
  });
  ok('admin suspends the agent → 200', suspend.status === 200 && suspend.body.status === 'suspended', `got ${suspend.status}`);

  // 9 — suspended login refused
  const suspendedLogin = await login('ops010-agent@e2e.invalid', AGENT_PASSWORD);
  ok('suspended agent login → 401', suspendedLogin.status === 401, `got ${suspendedLogin.status}`);

  // 10 — self-lockout
  const selfRole = await api(adminToken, 'PATCH', `/admin/users/${adminId}/role`, {
    role: 'support',
  });
  ok('admin re-roles self → 403', selfRole.status === 403, `got ${selfRole.status}`);

  const finalAudit = await auditCount();
  ok('audit rows == create + role_change + suspend + denied self-role = 4',
    finalAudit.n === 4, `got ${finalAudit.n} (${JSON.stringify(finalAudit.actions)})`);
}

let errored = false;

try {
  await main();
} catch (error) {
  errored = true;
  console.error('  [FAIL] harness error:', error && error.message ? error.message : error);
} finally {
  if (server) server.kill('SIGTERM');
  if (client) await client.end().catch(() => undefined);
}

console.log(
  failures === 0 && !errored
    ? '\nOPS-010-E2E: PASS (all steps green)'
    : `\nOPS-010-E2E: FAIL (${failures} step(s) failed${errored ? ' + harness error' : ''})`,
);
process.exit(failures === 0 && !errored ? 0 : 1);
