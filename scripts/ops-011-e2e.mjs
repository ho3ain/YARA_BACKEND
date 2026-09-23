/**
 * OPS-011 end-to-end gate — the permission layer against the REAL stack.
 *
 * Drives the compiled server (dist/src/main.js) over real HTTP against a
 * freshly migrated throwaway database and proves the roadmap acceptance
 * chain for `admin/users` (the surface gated by `users.manage`):
 *
 *   1. anonymous  GET /admin/users          → 401
 *   2. support account WITHOUT the grant    → 403, envelope code PERMISSION_DENIED
 *   3. grant inserted (support → users.manage)   [fixture SQL in the throwaway DB]
 *   4. SAME token, SAME request             → 200 (grant effective without logout)
 *   5. grant deleted                              [fixture SQL]
 *   6. SAME token, SAME request             → 403 immediately (cutoff, no logout)
 *   7. suspended support account            → 403 (current-state resolution)
 *
 * The fixtures are the bootstrap admin and the role_permissions rows inside
 * this throwaway-DB harness — never a migration, never a real database.
 */
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import bcrypt from 'bcrypt';
import pg from 'pg';

const PORT = Number(process.env.E2E_PORT || 3999);
const BASE = `http://127.0.0.1:${PORT}`;
const ADMIN_PASSWORD = 'Adm1n-Bootstrap!';
const AGENT_PASSWORD = 'Ag3nt-Provisioned!';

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
    stdio: ['ignore', 'ignore', 'pipe'],
  });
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
  return { status: res.status, body: await res.json().catch(() => ({})) };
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
  return { status: res.status, body: await res.json().catch(() => ({})) };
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

  // Fixture hygiene for re-runs against the same throwaway DB.
  await client.query(`DELETE FROM auth.users WHERE email LIKE 'ops011-%'`);

  // Fixtures (throwaway DB): bootstrap admin + a support account created
  // through the real API (which also re-proves the OPS-010 chain).
  const adminId = crypto.randomUUID();
  const adminSalt = crypto.randomBytes(16).toString('hex');
  const adminHash = await bcrypt.hash(ADMIN_PASSWORD + adminSalt, 12);
  await client.query(
    `INSERT INTO auth.users (user_id, email, phone_number, password_hash, salt, role, status)
     VALUES ($1, $2, $3, $4, $5, 'admin', 'active')`,
    [adminId, 'ops011-admin@e2e.invalid', '+989120000010', adminHash, adminSalt],
  );

  await startServer();
  console.log('  [setup] server is up');

  const adminLogin = await login('ops011-admin@e2e.invalid', ADMIN_PASSWORD);
  ok('admin login → 200', adminLogin.status === 200, `got ${adminLogin.status}`);
  const adminToken = adminLogin.body.access_token;

  const created = await api(adminToken, 'POST', '/admin/users', {
    email: 'ops011-agent@e2e.invalid',
    phone_number: '+989120000011',
    password: AGENT_PASSWORD,
    password_confirmation: AGENT_PASSWORD,
    first_name: 'Ops',
    last_name: 'Staff',
    role: 'support',
  });
  ok('admin provisions a support account → 201', created.status === 201, `got ${created.status}`);

  const agentLogin = await login('ops011-agent@e2e.invalid', AGENT_PASSWORD);
  ok('support account logs in → 200', agentLogin.status === 200, `got ${agentLogin.status}`);
  const agentToken = agentLogin.body.access_token;

  // 1 — anonymous
  const anon = await api(null, 'GET', '/admin/users');
  ok('anonymous GET /admin/users → 401', anon.status === 401, `got ${anon.status}`);

  // 2 — no grant → 403 PERMISSION_DENIED
  const denied = await api(agentToken, 'GET', '/admin/users');
  ok('support WITHOUT grant → 403', denied.status === 403, `got ${denied.status}`);
  ok('envelope carries stable code PERMISSION_DENIED',
    denied.body.code === 'PERMISSION_DENIED', `got ${denied.body.code}`);

  // 3+4 — grant takes effect on the next request, same token, no logout
  await client.query(
    `INSERT INTO auth.role_permissions (role, permission_id)
     SELECT 'support', permission_id FROM auth.permissions WHERE code = 'users.manage'
     ON CONFLICT (role, permission_id) DO NOTHING`,
  );
  const allowed = await api(agentToken, 'GET', '/admin/users');
  ok('support WITH grant → 200 on the SAME token (no logout)', allowed.status === 200, `got ${allowed.status}`);
  ok('response is the explicit projection list',
    Array.isArray(allowed.body.users) && typeof allowed.body.total === 'number');

  // 5+6 — revocation cuts access immediately, same token
  await client.query(
    `DELETE FROM auth.role_permissions
      WHERE role = 'support'
        AND permission_id = (SELECT permission_id FROM auth.permissions WHERE code = 'users.manage')`,
  );
  const cutOff = await api(agentToken, 'GET', '/admin/users');
  ok('grant removed → 403 immediately (same token, no logout)', cutOff.status === 403, `got ${cutOff.status}`);

  // 7 — suspension is honored by the same current-state resolution
  await client.query(
    `INSERT INTO auth.role_permissions (role, permission_id)
     SELECT 'support', permission_id FROM auth.permissions WHERE code = 'users.manage'
     ON CONFLICT (role, permission_id) DO NOTHING`,
  );
  const reAllowed = await api(agentToken, 'GET', '/admin/users');
  ok('grant re-inserted → 200 again', reAllowed.status === 200, `got ${reAllowed.status}`);
  await client.query(`UPDATE auth.users SET status='suspended' WHERE email='ops011-agent@e2e.invalid'`);
  const suspended = await api(agentToken, 'GET', '/admin/users');
  ok('suspended account → 403 even with the grant (current-state, live token)', suspended.status === 403, `got ${suspended.status}`);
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
    ? '\nOPS-011-E2E: PASS (all steps green)'
    : `\nOPS-011-E2E: FAIL (${failures} step(s) failed${errored ? ' + harness error' : ''})`,
);
process.exit(failures === 0 && !errored ? 0 : 1);
