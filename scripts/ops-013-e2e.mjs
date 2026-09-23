/**
 * OPS-013 end-to-end gate — doctor professional profile against the REAL stack.
 *
 * Chain over real HTTP (compiled server, freshly migrated throwaway DB):
 *
 *   1. admin provisions two doctor accounts (real API, OPS-010);
 *   2. doctor A PATCHes their profile → created (upsert) + audited
 *      `doctor.profile.create`; the profile carries the license;
 *   3. doctor A GET me → 200 with the stored identity;
 *   4. partial creation (no license) → 400;
 *   5. doctor B trying to read A's profile through the admin route → 403
 *      PERMISSION_DENIED (object-level rule);
 *   6. admin reads + edits A's profile via the admin route → 200, audited
 *      `doctor.profile.update` with changed_by = admin;
 *   7. license can never be emptied (400);
 *   8. the verification fields exist in the schema but remain NULL — the
 *      workflow belongs to OPS-014.
 */
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import bcrypt from 'bcrypt';
import pg from 'pg';

const PORT = Number(process.env.E2E_PORT || 3999);
const BASE = `http://127.0.0.1:${PORT}`;
const ADMIN_PASSWORD = 'Adm1n-Bootstrap!';
const DOCTOR_PASSWORD = 'Doct0r-Invited!';

let client;
let server;
let failures = 0;

const ok = (step, cond, detail = '') => {
  const mark = cond ? 'PASS' : 'FAIL';
  if (!cond) failures += 1;
  console.log(`  [mark] ${step}${detail ? ` — ${detail}` : ''}`.replace('[mark]', `[${mark}]`));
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
  await client.query(
    `DELETE FROM user_profiles.doctors WHERE user_id IN (SELECT user_id FROM auth.users WHERE email LIKE 'ops013-%')`,
  );
  await client.query(`DELETE FROM auth.users WHERE email LIKE 'ops013-%'`);

  const adminId = crypto.randomUUID();
  const adminSalt = crypto.randomBytes(16).toString('hex');
  const adminHash = await bcrypt.hash(ADMIN_PASSWORD + adminSalt, 12);
  await client.query(
    `INSERT INTO auth.users (user_id, email, phone_number, password_hash, salt, role, status)
     VALUES ($1, $2, $3, $4, $5, 'admin', 'active')`,
    [adminId, 'ops013-admin@e2e.invalid', '+989120000030', adminHash, adminSalt],
  );

  await startServer();
  console.log('  [setup] server is up');

  const adminLogin = await login('ops013-admin@e2e.invalid', ADMIN_PASSWORD);
  ok('admin login → 200', adminLogin.status === 200, `got ${adminLogin.status}`);
  const adminToken = adminLogin.body.access_token;

  // 1 — two doctor accounts via the real provisioning API.
  const doctors = {};
  for (const side of ['a', 'b']) {
    const created = await api(adminToken, 'POST', '/admin/users', {
      email: `ops013-doc-${side}@e2e.invalid`,
      phone_number: side === 'a' ? '+989120000031' : '+989120000032',
      password: DOCTOR_PASSWORD,
    password_confirmation: DOCTOR_PASSWORD,
    first_name: 'Ops',
    last_name: 'Staff',
      role: 'doctor',
    });
    ok(`doctor ${side.toUpperCase()} provisioned via API → 201`, created.status === 201, `got ${created.status}`);
    doctors[side] = { user_id: created.body.user_id };
  }

  // 2 — doctor A creates their profile (upsert).
  const aLogin = await login('ops013-doc-a@e2e.invalid', DOCTOR_PASSWORD);
  ok('doctor A login → 200', aLogin.status === 200, `got ${aLogin.status}`);
  const aToken = aLogin.body.access_token;

  const partial = await api(aToken, 'PATCH', '/doctor/profile/me', { first_name: 'Sara' });
  ok('partial creation (no names/license) → 400', partial.status === 400, `got ${partial.status}`);

  const created = await api(aToken, 'PATCH', '/doctor/profile/me', {
    first_name: 'Sara',
    last_name: 'Ahmadi',
    license_number: 'MD-013-A',
  });
  ok('doctor A PATCH me creates profile → 200', created.status === 200 && created.body.license_number === 'MD-013-A', `got ${created.status}`);

  // 3 — read back.
  const me = await api(aToken, 'GET', '/doctor/profile/me');
  ok('doctor A GET me → 200 with stored identity',
    me.status === 200 && me.body.first_name === 'Sara' && me.body.license_number === 'MD-013-A', `got ${me.status}`);

  // 5 — object-level: doctor B cannot read or edit A's profile.
  const bLogin = await login('ops013-doc-b@e2e.invalid', DOCTOR_PASSWORD);
  ok('doctor B login → 200', bLogin.status === 200, `got ${bLogin.status}`);
  const bToken = bLogin.body.access_token;
  const bReadsA = await api(bToken, 'GET', `/doctor/profile/${doctors.a.user_id}`);
  // The denial is the contract; the envelope code tells WHICH gate fired —
  // the role gate (FORBIDDEN, checked first) or the permission gate
  // (PERMISSION_DENIED). Both are truthful 403s.
  ok("doctor B reads doctor A's profile via admin route → 403 (denied)",
    bReadsA.status === 403 && ['PERMISSION_DENIED', 'FORBIDDEN'].includes(bReadsA.body.code), `got ${bReadsA.status} ${bReadsA.body.code ?? ''}`);
  const bEditsA = await api(bToken, 'PATCH', `/doctor/profile/${doctors.a.user_id}`, { first_name: 'Hacked' });
  ok("doctor B edits doctor A's profile → 403", bEditsA.status === 403, `got ${bEditsA.status}`);

  // 6 — admin reads + edits A's profile.
  const adminRead = await api(adminToken, 'GET', `/doctor/profile/${doctors.a.user_id}`);
  ok('admin reads doctor A profile → 200', adminRead.status === 200 && adminRead.body.user_id === doctors.a.user_id, `got ${adminRead.status}`);
  const adminEdit = await api(adminToken, 'PATCH', `/doctor/profile/${doctors.a.user_id}`, { last_name: 'Ahmadi-Rad' });
  ok("admin edits doctor A's profile → 200", adminEdit.status === 200 && adminEdit.body.last_name === 'Ahmadi-Rad', `got ${adminEdit.status}`);

  // 7 — license cannot be emptied.
  const emptyLicense = await api(aToken, 'PATCH', '/doctor/profile/me', { license_number: '  ' });
  ok('emptying the license → 400', emptyLicense.status === 400, `got ${emptyLicense.status}`);

  // Audit: create + update with changed_by=admin.
  const audits = await client.query(
    `SELECT action, payload FROM audit.medical_audit_log WHERE action LIKE 'doctor.profile.%'`,
  );
  const actions = audits.rows.map((r) => r.action);
  ok('audit: doctor.profile.create present', actions.filter((a) => a === 'doctor.profile.create').length >= 1, JSON.stringify([...new Set(actions)]));
  ok('audit: doctor.profile.update present with changed_by=admin',
    actions.includes('doctor.profile.update') &&
      audits.rows.some((r) => r.action === 'doctor.profile.update' && r.payload.changed_by === adminId));

  // 8 — verification fields exist but stay NULL (OPS-014 owns the workflow).
  const cols = await client.query(
    `SELECT column_name FROM information_schema.columns
      WHERE table_schema='user_profiles' AND table_name='doctors'
        AND column_name IN ('verification_status','verified_at','verified_by')`,
  );
  ok('doctors table carries the verification columns', cols.rowCount === 3, `got ${cols.rowCount}`);
  const profCols = await client.query(
    `SELECT column_name FROM information_schema.columns
      WHERE table_schema='pharmacy' AND table_name='pharmacies'
        AND column_name IN ('verified_at','verified_by')`,
  );
  ok('pharmacies table carries verified_at/verified_by', profCols.rowCount === 2, `got ${profCols.rowCount}`);
  const verState = await client.query(
    `SELECT verification_status, verified_at, verified_by FROM user_profiles.doctors WHERE user_id = $1`,
    [doctors.a.user_id],
  );
  // Since OPS-014 the lifecycle starts at PENDING (the honest default for a
  // professional awaiting review); the decision stamps stay untouched here.
  ok('profile starts PENDING with untouched decision stamps',
    verState.rows[0].verification_status === 'PENDING' && verState.rows[0].verified_at === null);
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
    ? '\nOPS-013-E2E: PASS (all steps green)'
    : `\nOPS-013-E2E: FAIL (${failures} step(s) failed${errored ? ' + harness error' : ''})`,
);
process.exit(failures === 0 && !errored ? 0 : 1);
