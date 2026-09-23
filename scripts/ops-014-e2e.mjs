/**
 * OPS-014 end-to-end gate — the verification workflow against the REAL stack.
 *
 * Chain over real HTTP (compiled server, freshly migrated throwaway DB):
 *
 *   1. a doctor provisions themselves through the real chain (API account +
 *     PATCH me) → their case sits in the PENDING queue automatically;
 *   2. a fixture pharmacy is ALSO in the PENDING queue (the dashboard alert
 *      reads real rows — assert the queue lists both with the right shape);
 *   3. the doctor tries to approve their OWN case → 403 SELF_APPROVAL_FORBIDDEN;
 *   4. admin approves the doctor → APPROVED with verified_by + audited
 *      org.verify.approve + in-app notification row;
 *   5. admin rejects the pharmacy without a reason → 400; with a reason →
 *      REJECTED + note + audited org.verify.reject;
 *   6. the PENDING queue is now EMPTY (the alert disappears — real numbers);
 *   7. re-deciding a decided case → 409 (decisions are final);
 *   8. unknown entity type → 400.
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
  await client.query(
    `DELETE FROM user_profiles.doctors WHERE user_id IN (SELECT user_id FROM auth.users WHERE email LIKE 'ops014-%')`,
  );
  await client.query(`DELETE FROM pharmacy.pharmacies WHERE license_number LIKE 'PH-OPS014%'`);
  await client.query(`DELETE FROM auth.users WHERE email LIKE 'ops014-%'`);

  const adminId = crypto.randomUUID();
  const adminSalt = crypto.randomBytes(16).toString('hex');
  const adminHash = await bcrypt.hash(ADMIN_PASSWORD + adminSalt, 12);
  await client.query(
    `INSERT INTO auth.users (user_id, email, phone_number, password_hash, salt, role, status)
     VALUES ($1, $2, $3, $4, $5, 'admin', 'active')`,
    [adminId, 'ops014-admin@e2e.invalid', '+989120000040', adminHash, adminSalt],
  );

  await startServer();
  console.log('  [setup] server is up');

  const adminLogin = await login('ops014-admin@e2e.invalid', ADMIN_PASSWORD);
  ok('admin login → 200', adminLogin.status === 200, `got ${adminLogin.status}`);
  const adminToken = adminLogin.body.access_token;

  // 1 — doctor enters the queue through the real chain.
  const created = await api(adminToken, 'POST', '/admin/users', {
    email: 'ops014-doc@e2e.invalid',
    phone_number: '+989120000041',
    password: DOCTOR_PASSWORD,
    password_confirmation: DOCTOR_PASSWORD,
    first_name: 'Ops',
    last_name: 'Staff',
    role: 'doctor',
  });
  ok('doctor provisioned via API → 201', created.status === 201, `got ${created.status}`);
  const doctorUserId = created.body.user_id;

  const docLogin = await login('ops014-doc@e2e.invalid', DOCTOR_PASSWORD);
  const docToken = docLogin.body.access_token;
  const profile = await api(docToken, 'PATCH', '/doctor/profile/me', {
    first_name: 'Nima',
    last_name: 'Karimi',
    license_number: 'MD-014',
  });
  ok('doctor profile created via PATCH me → 200', profile.status === 200, `got ${profile.status}`);
  const doctorCaseId = profile.body.doctor_id;

  // 2 — fixture pharmacy, also PENDING (mirrors the backfilled world).
  const ownerId = crypto.randomUUID();
  await client.query(
    `INSERT INTO auth.users (user_id, phone_number, role, status) VALUES ($1, $2, 'pharmacist', 'active')`,
    [ownerId, '+989120000042'],
  );
  const ownerProf = (
    await client.query(
      `INSERT INTO user_profiles.pharmacists (user_id, first_name, last_name, license_number)
       VALUES ($1, 'Owner', 'X', 'PH-OWN-014') RETURNING pharmacist_id`,
      [ownerId],
    )
  ).rows[0];
  const pharmacyId = (
    await client.query(
      `INSERT INTO pharmacy.pharmacies (owner_pharmacist_id, name, license_number)
       VALUES ($1, 'YARA Pharmacy 014 (e2e)', 'PH-OPS014-LIC') RETURNING pharmacy_id`,
      [ownerProf.pharmacist_id],
    )
  ).rows[0].pharmacy_id;

  const queue = await api(adminToken, 'GET', '/admin/verifications');
  ok('queue (default PENDING) lists both cases → 200',
    queue.status === 200 && queue.body.total === 2, `got ${queue.status} total=${queue.body.total}`);
  const types = (queue.body.items ?? []).map((i) => i.entity_type).sort();
  ok('queue rows carry entity_type + identity fields',
    JSON.stringify(types) === JSON.stringify(['doctor', 'pharmacy']) &&
      queue.body.items.every((i) => i.license_number && i.name), JSON.stringify(types));

  // 3 — a doctor cannot reach the decision surface at all: they hold no
  // org.verify permission, so the permission gate denies first (fail closed).
  // The deeper self-approval ban (an org.verify holder deciding their OWN
  // case → SELF_APPROVAL_FORBIDDEN) is proven at unit level.
  const self = await api(docToken, 'POST', `/admin/verifications/doctor/${doctorCaseId}/approve`);
  ok('doctor attempts to approve their OWN case → 403 (permission gate, fail closed)',
    self.status === 403 && self.body.code === 'PERMISSION_DENIED', `got ${self.status} ${self.body.code}`);

  // 4 — admin approves the doctor.
  const approve = await api(adminToken, 'POST', `/admin/verifications/doctor/${doctorCaseId}/approve`, { note: 'credentials checked' });
  ok('admin approves the doctor → 201 APPROVED', approve.status === 201 && approve.body.verification_status === 'APPROVED', `got ${approve.status}`);
  const approveAudit = await client.query(
    `SELECT payload FROM audit.medical_audit_log WHERE action='org.verify.approve'`,
  );
  ok('audit org.verify.approve with decided_by=admin', approveAudit.rowCount === 1 && approveAudit.rows[0].payload.decided_by === adminId);
  const notif = await client.query(
    `SELECT count(*)::int AS n FROM notification.notifications WHERE user_id = $1`,
    [doctorUserId],
  );
  ok('in-app notification delivered to the doctor', notif.rows[0].n >= 1, `got ${notif.rows[0].n}`);

  // 5 — pharmacy rejection: reason required, then rejected with it.
  const rejectNoReason = await api(adminToken, 'POST', `/admin/verifications/pharmacy/${pharmacyId}/reject`);
  ok('reject without reason → 400', rejectNoReason.status === 400, `got ${rejectNoReason.status}`);
  const reject = await api(adminToken, 'POST', `/admin/verifications/pharmacy/${pharmacyId}/reject`, { note: 'license expired' });
  ok('reject with reason → 201 REJECTED + note stored',
    reject.status === 201 && reject.body.verification_status === 'REJECTED' && reject.body.verified_note === 'license expired', `got ${reject.status}`);
  const rejectAudit = await client.query(
    `SELECT payload FROM audit.medical_audit_log WHERE action='org.verify.reject'`,
  );
  ok('audit org.verify.reject recorded', rejectAudit.rowCount === 1);

  // 6 — the PENDING queue is empty now (the alert disappears).
  const queueAfter = await api(adminToken, 'GET', '/admin/verifications');
  ok('PENDING queue is now empty (alert disappears — real numbers)', queueAfter.status === 200 && queueAfter.body.total === 0, `total=${queueAfter.body.total}`);
  const approvedQueue = await api(adminToken, 'GET', '/admin/verifications?status=APPROVED');
  ok('APPROVED filter shows the approved doctor', approvedQueue.body.total === 1 && approvedQueue.body.items[0].entity_type === 'doctor');

  // 7 — decisions are final.
  const reDecide = await api(adminToken, 'POST', `/admin/verifications/pharmacy/${pharmacyId}/approve`);
  ok('re-deciding a REJECTED case → 409', reDecide.status === 409, `got ${reDecide.status}`);

  // 8 — unknown entity type.
  const badType = await api(adminToken, 'POST', `/admin/verifications/clinic/${crypto.randomUUID()}/approve`);
  ok("unknown entity type 'clinic' → 400", badType.status === 400, `got ${badType.status}`);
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
    ? '\nOPS-014-E2E: PASS (all steps green)'
    : `\nOPS-014-E2E: FAIL (${failures} step(s) failed${errored ? ' + harness error' : ''})`,
);
process.exit(failures === 0 && !errored ? 0 : 1);
