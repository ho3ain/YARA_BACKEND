/**
 * OPS-016 — FINAL PHASE-1 INTEGRATION GATE (scenarios A–H) against the REAL
 * stack: compiled server, freshly migrated throwaway DB. Every scenario runs
 * on a REAL Phase-1 contract — no fabricated domain behavior.
 *
 *   A  legit member ALLOW          — org member lists their org's refills → 200
 *                                    (OPS-012 membership-derived scoping)
 *   B  wrong org DENY              — member B acts on org A's refill row → 403
 *                                    (object-level, cross-tenant)
 *   C  missing permission DENY     — support without the grant → 403
 *                                    PERMISSION_DENIED on admin/users (OPS-011)
 *   D  suspended DENY              — suspended membership → same token → 403
 *                                    immediately (OPS-012 lifecycle)
 *   E  missing relationship DENY   — doctor without connection → 403
 *                                    HEALTH_ACCESS_DENIED/NO_ACTIVE_CONNECTION
 *                                    + deny audit (OPS-015)
 *   F  revoked relationship DENY   — revoked connection → 403 instantly
 *   G  sensitive read ALLOW + view audit — connection + access_reason → 200
 *                                    + health.view allowed (reason+correlation)
 *   H  denied sensitive read       — L2 without access_reason → 403
 *                                    MISSING_ACCESS_REASON + deny audit
 */
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import bcrypt from 'bcrypt';
import pg from 'pg';

const PORT = Number(process.env.E2E_PORT || 3999);
const BASE = `http://127.0.0.1:${PORT}`;
const ADMIN_PASSWORD = 'Adm1n-Bootstrap!';
const MEMBER_PASSWORD = 'Pharm1cy-Staff!';
const AGENT_PASSWORD = 'Supp0rt-Agent!';
const DOCTOR_PASSWORD = 'Doct0r-Invited!';
const PATIENT_PASSWORD = 'Pat1ent-Self!';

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

const CORRELATION = 'corr-ops-016-final-gate';

async function lastHealthViewAudit(entityId) {
  const res = await client.query(
    `SELECT payload FROM audit.medical_audit_log
      WHERE action = 'health.view' AND entity_id = $1
      ORDER BY created_at DESC LIMIT 1`,
    [entityId],
  );
  return res.rows[0]?.payload ?? null;
}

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

async function cleanFixtures() {
  // Children before parents; ops016-scoped only.
  await client.query(
    `DELETE FROM pharmacy.refill_requests WHERE pharmacy_id IN
       (SELECT pharmacy_id FROM pharmacy.pharmacies
         WHERE license_number LIKE 'PH-LIC-%-016' OR name LIKE '%016 (e2e)')`,
  );
  await client.query(
    `DELETE FROM medication.patient_medications WHERE patient_id IN
       (SELECT patient_id FROM user_profiles.patients WHERE first_name = 'OPS016')`,
  );
  await client.query(
    `DELETE FROM organization.organization_member WHERE user_id IN
       (SELECT user_id FROM auth.users WHERE email LIKE 'ops016-%')`,
  );
  await client.query(
    `DELETE FROM pharmacy.pharmacies
       WHERE license_number LIKE 'PH-LIC-%-016' OR name LIKE '%016 (e2e)'`,
  );
  await client.query(
    `DELETE FROM organization.organization WHERE name LIKE '%016 (e2e)'`,
  );
  await client.query(
    `DELETE FROM user_profiles.pharmacists WHERE user_id IN
       (SELECT user_id FROM auth.users WHERE email LIKE 'ops016-%')`,
  );
  await client.query(
    `DELETE FROM connections WHERE acceptor_account_id IN
       (SELECT user_id FROM auth.users WHERE email LIKE 'ops016-%')`,
  );
  await client.query(
    `DELETE FROM user_profiles.patient_caregivers WHERE caregiver_id IN
       (SELECT caregiver_id FROM user_profiles.caregivers WHERE user_id IN
         (SELECT user_id FROM auth.users WHERE email LIKE 'ops016-%'))`,
  );
  await client.query(
    `DELETE FROM user_profiles.caregivers WHERE user_id IN
       (SELECT user_id FROM auth.users WHERE email LIKE 'ops016-%')`,
  );
  await client.query(
    `DELETE FROM user_profiles.patients WHERE user_id IN
       (SELECT user_id FROM auth.users WHERE email LIKE 'ops016-%')
        OR first_name = 'OPS016'`,
  );
  await client.query(
    `DELETE FROM user_profiles.doctors WHERE user_id IN
       (SELECT user_id FROM auth.users WHERE email LIKE 'ops016-%')`,
  );
  await client.query(`DELETE FROM auth.users WHERE email LIKE 'ops016-%'`);
  // Scenario C needs the pristine seed: no support grant may exist.
  await client.query(
    `DELETE FROM auth.role_permissions WHERE role = 'support'
       AND permission_id = (SELECT permission_id FROM auth.permissions WHERE code = 'users.manage')`,
  );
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
  await cleanFixtures();

  // --- fixtures -----------------------------------------------------------
  const adminId = await seedUser(
    'ops016-admin@e2e.invalid', '+989120000060', ADMIN_PASSWORD, 'admin',
  );
  const patientUserId = await seedUser(
    'ops016-patient@e2e.invalid', '+989120000061', PATIENT_PASSWORD, 'patient',
  );
  const patientId = (
    await client.query(
      `INSERT INTO user_profiles.patients (patient_id, user_id, first_name, last_name, preferred_language, timezone, status)
       VALUES ($1, $2, 'OPS016', 'Patient', 'fa', 'Asia/Tehran', 'active') RETURNING patient_id`,
      [crypto.randomUUID(), patientUserId],
    )
  ).rows[0].patient_id;

  // Org A + org B: each with a separate owner identity and an API-provisioned
  // STAFF member under test (the tiering the OPS-012 contract enforces).
  const orgs = {};
  for (const side of ['a', 'b']) {
    const ownerId = await seedUser(
      `ops016-owner-${side}@e2e.invalid`,
      side === 'a' ? '+989120000062' : '+989120000064',
      MEMBER_PASSWORD, 'pharmacist',
    );
    const ownerProf = (
      await client.query(
        `INSERT INTO user_profiles.pharmacists (user_id, first_name, last_name, license_number)
         VALUES ($1, 'Owner', $2, $3) RETURNING pharmacist_id`,
        [ownerId, side.toUpperCase(), `OWN-LIC-${side.toUpperCase()}-016`],
      )
    ).rows[0];
    const pharmacyId = (
      await client.query(
        `INSERT INTO pharmacy.pharmacies (owner_pharmacist_id, name, license_number)
         VALUES ($1, $2, $3) RETURNING pharmacy_id`,
        [ownerProf.pharmacist_id, `YARA Pharmacy ${side.toUpperCase()} 016 (e2e)`, `PH-LIC-${side.toUpperCase()}-016`],
      )
    ).rows[0].pharmacy_id;
    await client.query(
      `INSERT INTO organization.organization (org_id, kind, name, status)
       VALUES ($1, 'pharmacy', $2, 'active')`,
      [pharmacyId, `YARA Pharmacy ${side.toUpperCase()} 016 (e2e)`],
    );
    await client.query(
      `UPDATE pharmacy.pharmacies SET organization_id = $1 WHERE pharmacy_id = $1`,
      [pharmacyId],
    );
    await client.query(
      `INSERT INTO organization.organization_member (organization_id, user_id, role_in_org, status, invited_by)
       VALUES ($1, $2, 'owner', 'active', $2)`,
      [pharmacyId, ownerId],
    );
    const med = (
      await client.query(
        `INSERT INTO medication.patient_medications (patient_id, custom_name) VALUES ($1, 'e2e med 016') RETURNING patient_medication_id`,
        [patientId],
      )
    ).rows[0];
    const refill = (
      await client.query(
        `INSERT INTO pharmacy.refill_requests (patient_id, patient_medication_id, pharmacy_id, status)
         VALUES ($1, $2, $3, 'PENDING') RETURNING id`,
        [patientId, med.patient_medication_id, pharmacyId],
      )
    ).rows[0];
    orgs[side] = { pharmacyId, refillId: refill.id };
  }

  await startServer();
  console.log('  [setup] server is up');
  const adminLogin = await login('ops016-admin@e2e.invalid', ADMIN_PASSWORD);
  ok('admin login → 200', adminLogin.status === 200, `got ${adminLogin.status}`);
  const adminToken = adminLogin.body.access_token;

  // Staff members are provisioned through the REAL chain (OPS-010), then
  // added to their org through the REAL membership surface (OPS-012).
  const members = {};
  for (const side of ['a', 'b']) {
    const created = await api(adminToken, 'POST', '/admin/users', {
      email: `ops016-member-${side}@e2e.invalid`,
      phone_number: side === 'a' ? '+989120000063' : '+989120000065',
      password: MEMBER_PASSWORD,
    password_confirmation: MEMBER_PASSWORD,
    first_name: 'Ops',
    last_name: 'Staff',
      role: 'pharmacist',
    });
    ok(`member ${side.toUpperCase()} provisioned via API → 201`, created.status === 201, `got ${created.status}`);
    members[side] = { userId: created.body.user_id };
    // The membership-derived scoping resolves the caller's professional
    // profile too (OPS-012 contract shape), so the staff member carries one.
    await client.query(
      `INSERT INTO user_profiles.pharmacists (user_id, first_name, last_name, license_number)
       VALUES ($1, 'Staff', $2, $3)`,
      [members[side].userId, side.toUpperCase(), `STAFF-LIC-${side.toUpperCase()}-016`],
    );
    const added = await api(adminToken, 'POST', `/admin/organizations/${orgs[side].pharmacyId}/members`, {
      user_id: members[side].userId,
      role_in_org: 'staff',
    });
    ok(`member ${side.toUpperCase()} added as STAFF of org ${side.toUpperCase()} → 201`, added.status === 201, `got ${added.status}`);
    const l = await login(`ops016-member-${side}@e2e.invalid`, MEMBER_PASSWORD);
    members[side].token = l.body.access_token;
    ok(`member ${side.toUpperCase()} login → 200`, l.status === 200, `got ${l.status}`);
  }

  // Scenario A — legit member ALLOW.
  const listA = await api(members.a.token, 'GET', '/pharmacist/refills');
  ok('A: member A refill list → 200 (membership-derived scope)', listA.status === 200, `got ${listA.status}`);
  const idsA = (listA.body.data ?? []).map((r) => r.id);
  ok('A: list shows org A refill and NOT org B rows',
    idsA.includes(orgs.a.refillId) && !idsA.includes(orgs.b.refillId), JSON.stringify(idsA));

  // Scenario B — wrong org DENY.
  const listB = await api(members.b.token, 'GET', '/pharmacist/refills');
  const idsB = (listB.body.data ?? []).map((r) => r.id);
  ok('B: member B list does NOT contain org A rows',
    listB.status === 200 && !idsB.includes(orgs.a.refillId), JSON.stringify(idsB));
  const cross = await api(members.b.token, 'POST', `/pharmacist/refills/${orgs.a.refillId}/approve`);
  ok('B: member B acts on org A refill row → 403 (object-level cross-tenant)',
    cross.status === 403, `got ${cross.status}`);

  // Scenario C — missing permission DENY (OPS-011).
  await api(adminToken, 'POST', '/admin/users', {
    email: 'ops016-agent@e2e.invalid',
    phone_number: '+989120000066',
    password: AGENT_PASSWORD,
    password_confirmation: AGENT_PASSWORD,
    first_name: 'Ops',
    last_name: 'Staff',
    role: 'support',
  });
  const agentLogin = await login('ops016-agent@e2e.invalid', AGENT_PASSWORD);
  ok('support agent login → 200', agentLogin.status === 200, `got ${agentLogin.status}`);
  const denied = await api(agentLogin.body.access_token, 'GET', '/admin/users');
  ok('C: support WITHOUT grant → 403 PERMISSION_DENIED',
    denied.status === 403 && denied.body.code === 'PERMISSION_DENIED',
    `got ${denied.status} ${denied.body.code}`);

  // Scenario D — suspended membership DENY (immediate, same token).
  const memberList = (
    await client.query(
      `SELECT member_id FROM organization.organization_member
        WHERE organization_id = $1 AND user_id = $2`,
      [orgs.a.pharmacyId, members.a.userId],
    )
  ).rows[0];
  const suspend = await api(adminToken, 'PATCH', `/admin/organizations/${orgs.a.pharmacyId}/members/${memberList.member_id}/status`, {
    status: 'suspended',
    reason: 'e2e policy suspension',
  });
  ok('D: suspend membership A → 200', suspend.status === 200, `got ${suspend.status}`);
  const suspendedList = await api(members.a.token, 'GET', '/pharmacist/refills');
  ok('D: suspended member → 403 immediately (same token, zero access)',
    suspendedList.status === 403, `got ${suspendedList.status}`);
  const reactivate = await api(adminToken, 'PATCH', `/admin/organizations/${orgs.a.pharmacyId}/members/${memberList.member_id}/status`, {
    status: 'active',
  });
  const backList = await api(members.a.token, 'GET', '/pharmacist/refills');
  ok('D: reactivated member → 200 again (current-state resolution)',
    reactivate.status === 200 && backList.status === 200, `got ${reactivate.status}/${backList.status}`);

  // Scenarios E–H — the minimum-necessary health access policy (OPS-015).
  const doctorCreated = await api(adminToken, 'POST', '/admin/users', {
    email: 'ops016-doc@e2e.invalid',
    phone_number: '+989120000067',
    password: DOCTOR_PASSWORD,
    password_confirmation: DOCTOR_PASSWORD,
    first_name: 'Ops',
    last_name: 'Staff',
    role: 'doctor',
  });
  ok('doctor provisioned via API → 201', doctorCreated.status === 201, `got ${doctorCreated.status}`);
  const doctorUserId = doctorCreated.body.user_id;
  const docLogin = await login('ops016-doc@e2e.invalid', DOCTOR_PASSWORD);
  const docToken = docLogin.body.access_token;

  const trend = (token, params, headers = {}) =>
    api(token, 'GET', `/measurement/analytics/trend?component_key=value&${params}`, undefined, {
      'x-request-id': CORRELATION,
      ...headers,
    });

  // E — missing relationship.
  const noRelation = await trend(docToken, `patient_id=${patientId}&access_reason=review`);
  ok('E: doctor WITHOUT connection → 403 HEALTH_ACCESS_DENIED/NO_ACTIVE_CONNECTION',
    noRelation.status === 403 &&
      noRelation.body.code === 'HEALTH_ACCESS_DENIED' &&
      noRelation.body.details?.reason_code === 'NO_ACTIVE_CONNECTION',
    `got ${noRelation.status} ${noRelation.body.code}/${noRelation.body.details?.reason_code}`);
  const eAudit = await lastHealthViewAudit(patientId);
  ok('E: denial is view-audited (health.view result=denied)',
    eAudit?.result === 'denied' && eAudit?.reason_code === 'NO_ACTIVE_CONNECTION',
    JSON.stringify(eAudit));

  // F — revoked relationship.
  await client.query(
    `INSERT INTO connections
       (requester_person_id, acceptor_account_id, acceptor_person_id, target_person_id, connection_type, permissions, status)
     VALUES ($1, $2, $3, $1, 'doctor', 'view_measurements', 'active')`,
    [patientId, doctorUserId, crypto.randomUUID()],
  );
  await client.query(
    `UPDATE connections SET status = 'revoked', revoked_at = now() WHERE acceptor_account_id = $1`,
    [doctorUserId],
  );
  const revoked = await trend(docToken, `patient_id=${patientId}&access_reason=review`);
  ok('F: REVOKED connection → 403 NO_ACTIVE_CONNECTION (access dies with the relationship)',
    revoked.status === 403 && revoked.body.details?.reason_code === 'NO_ACTIVE_CONNECTION',
    `got ${revoked.status} ${revoked.body.details?.reason_code}`);

  // G — sensitive read ALLOW + health.view audit (reason + correlation).
  await client.query(
    `UPDATE connections SET status = 'active', revoked_at = NULL WHERE acceptor_account_id = $1`,
    [doctorUserId],
  );
  const allowed = await trend(docToken, `patient_id=${patientId}&access_reason=ongoing treatment review`);
  ok('G: doctor WITH active connection + reason → 200', allowed.status === 200, `got ${allowed.status}`);
  const gAudit = await lastHealthViewAudit(patientId);
  ok('G: allowed view audited (result=allowed, reason + correlation id)',
    gAudit?.result === 'allowed' &&
      gAudit?.reason_code === 'ACTIVE_CONNECTION' &&
      gAudit?.access_reason === 'ongoing treatment review' &&
      gAudit?.correlation_id === CORRELATION,
    JSON.stringify(gAudit));

  // H — denied sensitive read + deny audit.
  const noReason = await trend(docToken, `patient_id=${patientId}`);
  ok('H: L2 view WITHOUT access_reason → 403 MISSING_ACCESS_REASON',
    noReason.status === 403 && noReason.body.details?.reason_code === 'MISSING_ACCESS_REASON',
    `got ${noReason.status} ${noReason.body.details?.reason_code}`);
  const hAudit = await lastHealthViewAudit(patientId);
  ok('H: denial audited (result=denied, reason_code=MISSING_ACCESS_REASON)',
    hAudit?.result === 'denied' && hAudit?.reason_code === 'MISSING_ACCESS_REASON',
    JSON.stringify(hAudit));

  console.log(
    failures === 0
      ? '\nOPS-016 FINAL PHASE-1 GATE: ALL PASS (A–H green)'
      : `\nOPS-016 FINAL PHASE-1 GATE: ${failures} FAILURE(S)`,
  );
  process.exitCode = failures === 0 ? 0 : 1;
}

let server2 = null;
async function finally_() {
  try {
    if (server) server.kill('SIGTERM');
  } catch { /* ignore */ }
  try {
    if (client) {
      try {
        await cleanFixtures();
      } finally {
        await client.end().catch(() => undefined);
      }
    }
  } catch { /* ignore */ }
  void server2;
}

main()
  .catch((err) => {
    console.error('e2e crashed:', err);
    process.exitCode = 1;
  })
  .finally(finally_);
