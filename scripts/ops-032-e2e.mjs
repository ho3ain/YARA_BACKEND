/**
 * OPS-032 end-to-end gate — the PERMISSION MATRIX of the Admin User 360.
 *
 * Freshly migrated throwaway DB → compiled server → real HTTP. Seeds a real
 * patient with REAL clinical rows (patient profile, a patient medication, a
 * prescription, a measurement) and runs the matrix:
 *
 *   1. users.read only                    → 200 detail, PII masked, ZERO
 *                                           clinical fields in the JSON;
 *   2. + users.pii.read                   → unmasked + users.pii.reveal audit
 *                                           for the TARGET (no PII in payload);
 *   3. users.health.read, NO reason       → 400 MISSING_ACCESS_REASON, no
 *                                           clinical data, no allowed audit;
 *   4. + reason, NO connection            → 403 HEALTH_ACCESS_DENIED
 *                                           (NO_ACTIVE_CONNECTION) — the
 *                                           locked policy: no admin bypass;
 *   5. + seeded ACTIVE connection + reason→ 200 with the REAL clinical rows
 *                                           + health.view allowed audit;
 *   6. users.read revoked                 → 403 PERMISSION_DENIED;
 *   7. unknown user                       → 404;
 *   8. erased user (audit record proves)  → 410 USER_ERASED;
 *   9. health.view audit rows carry result/reason WITHOUT clinical payloads;
 *  10. no clinical field ever appears in a denied/masked response body.
 */
import { spawn, execSync } from 'node:child_process';
import crypto from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import bcrypt from 'bcrypt';
import pg from 'pg';

const PORT = Number(process.env.E2E_PORT || 3997);
const BASE = `http://127.0.0.1:${PORT}`;
const DB = { host: '127.0.0.1', port: 55432, user: 'postgres', database: 'salamat_e2e_ops032' };
const ADMIN_PASSWORD = 'Adm1n-360!';
const CLINICAL_MARKER = 'OPS032-CLINICAL-ANGIPEX';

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

const mkUser = async (email, phone, role, password) => {
  const id = crypto.randomUUID();
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = await bcrypt.hash(password + salt, 12);
  await client.query(
    `INSERT INTO auth.users (user_id, email, phone_number, password_hash, salt, role, status)
     VALUES ($1,$2,$3,$4,$5,$6,'active')`,
    [id, email, phone, hash, salt, role],
  );
  return id;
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

  const adminId = await mkUser('ops032-admin@e2e.invalid', '+989150000501', 'admin', ADMIN_PASSWORD);
  const patientId = await mkUser('ops032-patient@e2e.invalid', '+989150000502', 'patient', 'P-' + crypto.randomUUID());

  // REAL clinical rows for the patient (the marker lets us assert leakage).
  const profilePatientId = crypto.randomUUID();
  await client.query(
    `INSERT INTO user_profiles.patients (patient_id, user_id, first_name, last_name) VALUES ($1,$2,'Sara','Ahmadi')`,
    [profilePatientId, patientId],
  );
  const med = crypto.randomUUID();
  await client.query(`INSERT INTO medication.medications (medication_id, name) VALUES ($1,$2)`, [med, CLINICAL_MARKER]);
  await client.query(
    `INSERT INTO medication.patient_medications (patient_medication_id, patient_id, medication_id, custom_name)
     VALUES ($1,$2,$3,$4)`,
    [crypto.randomUUID(), profilePatientId, med, CLINICAL_MARKER],
  );
  // prescriptions.pharmacy_id has a REAL FK → seed a real pharmacy chain.
  const ownerUid = await mkUser('ops032-owner@e2e.invalid', '+989150000504', 'pharmacist', 'X-' + crypto.randomUUID());
  const ownerPid = crypto.randomUUID();
  await client.query(
    `INSERT INTO user_profiles.pharmacists (pharmacist_id, user_id, first_name, last_name, license_number)
     VALUES ($1,$2,'O','W','PR-OPS032')`,
    [ownerPid, ownerUid],
  );
  const pharmacyId = crypto.randomUUID();
  await client.query(
    `INSERT INTO pharmacy.pharmacies (pharmacy_id, owner_pharmacist_id, name, license_number, is_active, verification_status)
     VALUES ($1,$2,'ops032-pharmacy','PH-OPS032',true,'APPROVED')`,
    [pharmacyId, ownerPid],
  );
  await client.query(
    `INSERT INTO prescription.prescriptions (prescription_id, pharmacy_id, patient_id, status, prescription_date)
     VALUES ($1,$2,$3,'PENDING','2026-09-01')`,
    [crypto.randomUUID(), pharmacyId, profilePatientId],
  );

  await startServer();
  console.log('  [setup] server is up');

  const adminLogin = await login('ops032-admin@e2e.invalid', ADMIN_PASSWORD);
  ok('admin login → 200', adminLogin.status === 200);
  const adminToken = adminLogin.body.access_token;

  // 1 — users.read only (pii + health revoked)
  await setGrant('users.pii.read', false);
  await setGrant('users.health.read', false);
  const d1 = await api(adminToken, `/admin/users/${patientId}`);
  ok('1. users.read only → 200', d1.status === 200, `got ${d1.status}`);
  ok('1. PII masked', d1.body?.email === 'o***@e***', `${d1.body?.email}`);
  ok('1. NO clinical fields anywhere in the JSON', !JSON.stringify(d1.body).includes(CLINICAL_MARKER) && !JSON.stringify(d1.body).includes('medications'));
  ok('1. role-profile facts present (names only)', d1.body?.profile?.first_name === 'Sara');

  // 2 — + users.pii.read
  await setGrant('users.pii.read', true);
  const d2 = await api(adminToken, `/admin/users/${patientId}`);
  ok('2. users.pii.read → unmasked', d2.body?.email === 'ops032-patient@e2e.invalid');
  const reveals = await client.query(
    `SELECT payload FROM audit.medical_audit_log WHERE action='users.pii.reveal' AND entity_id=$1`,
    [patientId],
  );
  ok('2. per-target users.pii.reveal audited', reveals.rowCount >= 1, `${reveals.rowCount}`);
  ok('2. no PII in audit payload', !JSON.stringify(reveals.rows).includes('ops032-patient@e2e.invalid'));

  // 3 — health.read WITHOUT reason → 400
  await setGrant('users.health.read', true);
  const h1 = await api(adminToken, `/admin/users/${patientId}/health`);
  ok('3. no access_reason → 400 MISSING_ACCESS_REASON', h1.status === 400 && h1.body?.code === 'MISSING_ACCESS_REASON', `${h1.status}/${h1.body?.code}`);
  ok('3. no clinical data returned', !JSON.stringify(h1.body ?? {}).includes(CLINICAL_MARKER));

  // 4 — with reason but NO connection → locked policy denies (no admin bypass)
  const h2 = await api(adminToken, `/admin/users/${patientId}/health?access_reason=support-ticket-991`);
  ok('4. reason but no connection → 403 HEALTH_ACCESS_DENIED', h2.status === 403 && h2.body?.code === 'HEALTH_ACCESS_DENIED', `${h2.status}/${h2.body?.code}`);
  ok('4. policy reason_code surfaced', h2.body?.details?.reason_code === 'NO_ACTIVE_CONNECTION', `${h2.body?.details?.reason_code}`);
  ok('4. no clinical data in denial', !JSON.stringify(h2.body ?? {}).includes(CLINICAL_MARKER));

  // 5 — seeded ACTIVE connection + reason → 200 with REAL rows
  await client.query(
    `INSERT INTO connections (requester_person_id, acceptor_account_id, acceptor_person_id, target_person_id, connection_type, permissions, status)
     VALUES ($1,$2,$3,$4,'care_team','','active')`,
    [patientId, adminId, adminId, patientId],
  );
  const h3 = await api(adminToken, `/admin/users/${patientId}/health?access_reason=support-ticket-991`);
  ok('5. policy allowed → 200', h3.status === 200, `got ${h3.status}`);
  ok('5. REAL clinical rows returned', JSON.stringify(h3.body ?? {}).includes(CLINICAL_MARKER));
  ok('5. bounded: medications ≤ 50', (h3.body?.medications ?? []).length <= 50);
  const allowedAudit = await client.query(
    `SELECT payload FROM audit.medical_audit_log WHERE action='health.view' AND entity_id=$1 AND payload->>'result'='allowed'`,
    [patientId],
  );
  ok('5. health.view allowed audit written', allowedAudit.rowCount >= 1, `${allowedAudit.rowCount}`);
  ok('5. audit carries reason+level, NOT clinical payloads',
    allowedAudit.rows.some((r) => r.payload?.access_reason === 'support-ticket-991' && r.payload?.level === 2)
    && !JSON.stringify(allowedAudit.rows).includes(CLINICAL_MARKER));

  // 4b — deny also audited
  const deniedAudit = await client.query(
    `SELECT count(*) n FROM audit.medical_audit_log WHERE action='health.view' AND entity_id=$1 AND payload->>'result'='denied'`,
    [patientId],
  );
  ok('4b. the earlier DENIAL was view-audited too', Number(deniedAudit.rows[0].n) >= 1, `${deniedAudit.rows[0].n}`);

  // 6 — users.read revoked → detail 403
  await setGrant('users.read', false);
  const d3 = await api(adminToken, `/admin/users/${patientId}`);
  ok('6. users.read revoked → 403 PERMISSION_DENIED', d3.status === 403 && d3.body?.code === 'PERMISSION_DENIED', `${d3.status}`);
  await setGrant('users.read', true);

  // 7 — unknown user → 404
  const d4 = await api(adminToken, `/admin/users/${crypto.randomUUID()}`);
  ok('7. unknown user → 404', d4.status === 404, `got ${d4.status}`);

  // 8 — erased user → 410 (real audit record proves erasure)
  const erasedId = await mkUser('ops032-erased@e2e.invalid', '+989150000503', 'patient', 'X-' + crypto.randomUUID());
  await client.query(`DELETE FROM auth.users WHERE user_id=$1`, [erasedId]);
  await client.query(
    `INSERT INTO audit.medical_audit_log (entity_type, entity_id, action, performed_by, payload)
     VALUES ('account',$1,'account.data_erased',$1,'{"tables":3,"total_rows":9}')`,
    [erasedId],
  );
  const d5 = await api(adminToken, `/admin/users/${erasedId}`);
  ok('8. erased user → HTTP 410 USER_ERASED envelope', d5.status === 410 && d5.body?.code === 'USER_ERASED', `http ${d5.status}/${d5.body?.code}`);

  // 10 — global leakage scan of every stored body so far is covered above.

  console.log(failures === 0 ? '\nOPS-032 E2E: ALL GREEN' : `\nOPS-032 E2E: ${failures} FAILURES`);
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
