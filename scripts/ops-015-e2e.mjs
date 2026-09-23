/**
 * OPS-015 end-to-end gate — the minimum-necessary health access policy
 * against the REAL stack (compiled server, freshly migrated throwaway DB).
 *
 *   1. a doctor with NO relationship to the patient hits the measurement
 *      trend surface → 403 HEALTH_ACCESS_DENIED / NO_ACTIVE_CONNECTION,
 *      and the denial is view-audited (health.view, result=denied);
 *   2. an L2 view without an access_reason is denied even before the
 *      relationship is consulted (MISSING_ACCESS_REASON — fail closed);
 *   3. an ACTIVE doctor→patient connection + a reason → 200, and the view
 *      is audited as allowed with the access reason and correlation id;
 *   4. L1 (activity aggregates) needs the relationship but NOT a reason —
 *      the request gets past the policy (404 for the missing plan, 403s are
 *      reserved for the policy);
 *   5. least privilege: a connection WITHOUT the endpoint's permission
 *      (view_measurements) → 403 PERMISSION_NOT_GRANTED;
 *   6. REVOKING the connection kills access instantly → 403
 *      NO_ACTIVE_CONNECTION (a revoked relationship is not a relationship);
 *   7. IDOR: the doctor's connection is object-scoped — another patient id
 *      they were never connected to → 403;
 *   8. the patient's SELF view is untouched (no reason, no relationship —
 *      backward compatible);
 *   9. the CAREGIVER path is untouched (relationship + permission, no
 *      health-policy reason required — backward compatible);
 *  10. admin has NO automatic clinical access → 403 at the role gate
 *      (the deeper policy would deny anyway — defense in depth).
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
const PATIENT_PASSWORD = 'Pat1ent-Self!';
const CAREGIVER_PASSWORD = 'Care1v-Giver!';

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

async function api(token, method, path, payload, extraHeaders = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...extraHeaders,
    },
    body: payload ? JSON.stringify(payload) : undefined,
  });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}

const CORRELATION = 'corr-ops-015-e2e';

async function lastHealthViewAudit(entityId) {
  const res = await client.query(
    `SELECT payload FROM audit.medical_audit_log
      WHERE action = 'health.view' AND entity_id = $1
      ORDER BY created_at DESC LIMIT 1`,
    [entityId],
  );
  return res.rows[0]?.payload ?? null;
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

  // Throwaway-DB fixture reset (children before parents).
  await client.query(
    `DELETE FROM connections WHERE acceptor_account_id IN
       (SELECT user_id FROM auth.users WHERE email LIKE 'ops015-%')`,
  );
  await client.query(
    `DELETE FROM user_profiles.patient_caregivers WHERE caregiver_id IN
       (SELECT caregiver_id FROM user_profiles.caregivers WHERE user_id IN
         (SELECT user_id FROM auth.users WHERE email LIKE 'ops015-%'))`,
  );
  await client.query(
    `DELETE FROM user_profiles.caregivers WHERE user_id IN
       (SELECT user_id FROM auth.users WHERE email LIKE 'ops015-%')`,
  );
  await client.query(
    `DELETE FROM user_profiles.patients WHERE user_id IN
       (SELECT user_id FROM auth.users WHERE email LIKE 'ops015-%')
        OR first_name = 'OPS015'`,
  );
  await client.query(
    `DELETE FROM user_profiles.doctors WHERE user_id IN
       (SELECT user_id FROM auth.users WHERE email LIKE 'ops015-%')`,
  );
  await client.query(`DELETE FROM auth.users WHERE email LIKE 'ops015-%'`);

  // --- fixtures -----------------------------------------------------------
  const adminId = crypto.randomUUID();
  const adminSalt = crypto.randomBytes(16).toString('hex');
  const adminHash = await bcrypt.hash(ADMIN_PASSWORD + adminSalt, 12);
  await client.query(
    `INSERT INTO auth.users (user_id, email, phone_number, password_hash, salt, role, status)
     VALUES ($1, $2, $3, $4, $5, 'admin', 'active')`,
    [adminId, 'ops015-admin@e2e.invalid', '+989120000050', adminHash, adminSalt],
  );

  await startServer();
  console.log('  [setup] server is up');

  const adminLogin = await login('ops015-admin@e2e.invalid', ADMIN_PASSWORD);
  ok('admin login → 200', adminLogin.status === 200, `got ${adminLogin.status}`);
  const adminToken = adminLogin.body.access_token;

  // The doctor is provisioned through the REAL chain (OPS-010). Patient and
  // caregiver are self-registration roles (deliberately NOT provisionable
  // through admin/users), so their accounts are seeded like the admin's and
  // the flows they exercise (self view / caregiver view) are the real ones.
  const doctorCreated = await api(adminToken, 'POST', '/admin/users', {
    email: 'ops015-doc@e2e.invalid',
    phone_number: '+989120000051',
    password: DOCTOR_PASSWORD,
    password_confirmation: DOCTOR_PASSWORD,
    first_name: 'Ops',
    last_name: 'Staff',
    role: 'doctor',
  });
  ok('doctor provisioned via API → 201', doctorCreated.status === 201, `got ${doctorCreated.status}`);
  const doctorUserId = doctorCreated.body.user_id;

  async function seedUser(email, phone, password, role) {
    const userId = crypto.randomUUID();
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = await bcrypt.hash(password + salt, 12);
    await client.query(
      `INSERT INTO auth.users (user_id, email, phone_number, password_hash, salt, role, status)
       VALUES ($1, $2, $3, $4, $5, $6, 'active')`,
      [userId, email, phone, hash, salt, role],
    );
    return userId;
  }
  const patientUserId = await seedUser(
    'ops015-patient@e2e.invalid', '+989120000052', PATIENT_PASSWORD, 'patient',
  );

  const patientId = (
    await client.query(
      `INSERT INTO user_profiles.patients (patient_id, user_id, first_name, last_name, preferred_language, timezone, status)
       VALUES ($1, $2, 'OPS015', 'Patient', 'fa', 'Asia/Tehran', 'active') RETURNING patient_id`,
      [crypto.randomUUID(), patientUserId],
    )
  ).rows[0].patient_id;

  // A SECOND Health Subject the doctor is never connected to (IDOR probe).
  const otherPatientId = (
    await client.query(
      `INSERT INTO user_profiles.patients (patient_id, first_name, last_name, preferred_language, timezone, status)
       VALUES ($1, 'OPS015', 'Other', 'fa', 'Asia/Tehran', 'active') RETURNING patient_id`,
      [crypto.randomUUID()],
    )
  ).rows[0].patient_id;

  const docLogin = await login('ops015-doc@e2e.invalid', DOCTOR_PASSWORD);
  ok('doctor login → 200', docLogin.status === 200, `got ${docLogin.status}`);
  const docToken = docLogin.body.access_token;

  const patientLogin = await login('ops015-patient@e2e.invalid', PATIENT_PASSWORD);
  ok('patient login → 200', patientLogin.status === 200, `got ${patientLogin.status}`);
  const patientToken = patientLogin.body.access_token;

  const trend = (token, params, headers = {}) =>
    api(token, 'GET', `/measurement/analytics/trend?component_key=value&${params}`, undefined, {
      'x-request-id': CORRELATION,
      ...headers,
    });

  // 1 — no relationship → denied + deny-audited.
  const noRelation = await trend(docToken, `patient_id=${patientId}&access_reason=review`);
  ok('doctor WITHOUT connection → 403 HEALTH_ACCESS_DENIED/NO_ACTIVE_CONNECTION',
    noRelation.status === 403 &&
      noRelation.body.code === 'HEALTH_ACCESS_DENIED' &&
      noRelation.body.details?.reason_code === 'NO_ACTIVE_CONNECTION',
    `got ${noRelation.status} ${JSON.stringify(noRelation.body).slice(0, 140)}`);
  const deniedAudit = await lastHealthViewAudit(patientId);
  ok('denial is view-audited (health.view result=denied, actor + level recorded)',
    deniedAudit?.result === 'denied' &&
      deniedAudit?.reason_code === 'NO_ACTIVE_CONNECTION' &&
      deniedAudit?.actor_role === 'doctor' &&
      deniedAudit?.level === 2,
    JSON.stringify(deniedAudit));

  // 2 — L2 without a reason → denied before the relationship is consulted.
  const noReason = await trend(docToken, `patient_id=${patientId}`);
  ok('L2 view WITHOUT access_reason → 403 MISSING_ACCESS_REASON (fail closed)',
    noReason.status === 403 && noReason.body.details?.reason_code === 'MISSING_ACCESS_REASON',
    `got ${noReason.status} ${noReason.body.details?.reason_code}`);

  // 3 — active connection + reason → allowed + audited.
  await client.query(
    `INSERT INTO connections
       (requester_person_id, acceptor_account_id, acceptor_person_id, target_person_id, connection_type, permissions, status)
     VALUES ($1, $2, $3, $1, 'doctor', 'view_measurements,view_activities', 'active')`,
    [patientId, doctorUserId, crypto.randomUUID()],
  );
  const allowed = await trend(docToken, `patient_id=${patientId}&access_reason=ongoing treatment review`);
  ok('doctor WITH active connection + reason → 200', allowed.status === 200, `got ${allowed.status}`);
  const allowedAudit = await lastHealthViewAudit(patientId);
  ok('allowed view is audited (health.view result=allowed, reason + correlation id recorded)',
    allowedAudit?.result === 'allowed' &&
      allowedAudit?.reason_code === 'ACTIVE_CONNECTION' &&
      allowedAudit?.access_reason === 'ongoing treatment review' &&
      allowedAudit?.correlation_id === CORRELATION,
    JSON.stringify(allowedAudit));

  // 4 — L1 aggregates: relationship required, reason NOT mandatory. The
  // request must get PAST the policy (the missing plan then 404s).
  const l1 = await api(docToken, 'GET',
    `/activities/analytics/stats?plan_id=${crypto.randomUUID()}&from=2026-01-01T00:00:00Z&to=2026-01-02T00:00:00Z&patient_id=${patientId}`);
  ok('L1 stats without reason passes the policy (404 for missing plan, not 403)',
    l1.status === 404, `got ${l1.status} ${JSON.stringify(l1.body).slice(0, 120)}`);

  // 5 — least privilege: strip the endpoint permission from the connection.
  await client.query(`UPDATE connections SET permissions = '' WHERE acceptor_account_id = $1`, [doctorUserId]);
  const notGranted = await trend(docToken, `patient_id=${patientId}&access_reason=review`);
  ok('connection WITHOUT view_measurements → 403 PERMISSION_NOT_GRANTED',
    notGranted.status === 403 && notGranted.body.details?.reason_code === 'PERMISSION_NOT_GRANTED',
    `got ${notGranted.status} ${notGranted.body.details?.reason_code}`);
  await client.query(`UPDATE connections SET permissions = 'view_measurements' WHERE acceptor_account_id = $1`, [doctorUserId]);

  // 6 — revocation kills access immediately.
  await client.query(
    `UPDATE connections SET status = 'revoked', revoked_at = now() WHERE acceptor_account_id = $1`,
    [doctorUserId],
  );
  const revoked = await trend(docToken, `patient_id=${patientId}&access_reason=review`);
  ok('REVOKED connection → 403 NO_ACTIVE_CONNECTION',
    revoked.status === 403 && revoked.body.details?.reason_code === 'NO_ACTIVE_CONNECTION',
    `got ${revoked.status} ${revoked.body.details?.reason_code}`);

  // 7 — IDOR probe: a patient id the doctor was never connected to.
  await client.query(
    `UPDATE connections SET status = 'active', revoked_at = NULL WHERE acceptor_account_id = $1`,
    [doctorUserId],
  );
  const idor = await trend(docToken, `patient_id=${otherPatientId}&access_reason=review`);
  ok('IDOR: connected patient ≠ requested patient → 403 NO_ACTIVE_CONNECTION',
    idor.status === 403 && idor.body.details?.reason_code === 'NO_ACTIVE_CONNECTION',
    `got ${idor.status} ${idor.body.details?.reason_code}`);

  // 8 — patient SELF view untouched (no reason, no relationship).
  const selfView = await trend(patientToken, '');
  ok('patient SELF view → 200 (backward compatible, no access_reason needed)',
    selfView.status === 200, `got ${selfView.status}`);

  // 9 — caregiver path untouched (relationship + permission, no reason).
  const caregiverUserId = await seedUser(
    'ops015-care@e2e.invalid', '+989120000053', CAREGIVER_PASSWORD, 'caregiver',
  );
  const caregiverId = (
    await client.query(
      `INSERT INTO user_profiles.caregivers (caregiver_id, user_id, first_name, last_name)
       VALUES ($1, $2, 'OPS015', 'Caregiver') RETURNING caregiver_id`,
      [crypto.randomUUID(), caregiverUserId],
    )
  ).rows[0].caregiver_id;
  await client.query(
    `INSERT INTO user_profiles.patient_caregivers (patient_id, caregiver_id, permissions)
     VALUES ($1, $2, ARRAY['view_measurements']::varchar[])`,
    [patientId, caregiverId],
  );
  const careLogin = await login('ops015-care@e2e.invalid', CAREGIVER_PASSWORD);
  const careToken = careLogin.body.access_token;
  const careView = await trend(careToken, `patient_id=${patientId}`);
  ok('caregiver view → 200 WITHOUT access_reason (caregiver path unchanged)',
    careView.status === 200, `got ${careView.status}`);

  // 10 — admin has NO automatic clinical access (role gate first; the
  // policy would deny anyway — defense in depth).
  const adminView = await trend(adminToken, `patient_id=${patientId}&access_reason=admin review`);
  ok('admin clinical analytics → 403 (no automatic clinical access)',
    adminView.status === 403 && adminView.body.code !== 'HEALTH_ACCESS_DENIED',
    `got ${adminView.status} ${adminView.body.error_code ?? adminView.body.message}`);

  console.log(failures === 0 ? '\nOPS-015 e2e: ALL PASS' : `\nOPS-015 e2e: ${failures} FAILURE(S)`);
  process.exitCode = failures === 0 ? 0 : 1;
}

async function finally_() {
  try {
    if (server) server.kill('SIGTERM');
  } catch { /* ignore */ }
  try {
    if (client) {
      await client.query(
        `DELETE FROM connections WHERE acceptor_account_id IN
           (SELECT user_id FROM auth.users WHERE email LIKE 'ops015-%')`,
      );
      await client.query(
        `DELETE FROM user_profiles.patient_caregivers WHERE caregiver_id IN
           (SELECT caregiver_id FROM user_profiles.caregivers WHERE user_id IN
             (SELECT user_id FROM auth.users WHERE email LIKE 'ops015-%'))`,
      );
      await client.query(
        `DELETE FROM user_profiles.caregivers WHERE user_id IN
           (SELECT user_id FROM auth.users WHERE email LIKE 'ops015-%')`,
      );
      await client.query(
        `DELETE FROM user_profiles.patients WHERE user_id IN
           (SELECT user_id FROM auth.users WHERE email LIKE 'ops015-%')
            OR first_name = 'OPS015'`,
      );
      await client.query(
        `DELETE FROM user_profiles.doctors WHERE user_id IN
           (SELECT user_id FROM auth.users WHERE email LIKE 'ops015-%')`,
      );
      await client.query(`DELETE FROM auth.users WHERE email LIKE 'ops015-%'`);
      await client.end();
    }
  } catch { /* ignore */ }
}

main()
  .catch((err) => {
    console.error('e2e crashed:', err);
    process.exitCode = 1;
  })
  .finally(finally_);
