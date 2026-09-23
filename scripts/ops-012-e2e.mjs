/**
 * OPS-012 end-to-end gate — organization + membership against the REAL stack.
 *
 * Runs the compiled server against a freshly migrated throwaway database and
 * proves the roadmap acceptance chain for pharmacy organizations:
 *
 *   1. two pharmacies (A, B) as fixtures mirroring the OPS-012 backfill,
 *      each with one PENDING refill request;
 *   2. the real API adds pharmacist A as a STAFF MEMBER of org A (and B of
 *      org B) — membership, not the deprecated column, is the scope;
 *   3. pharmacist A's refill list contains ONLY pharmacy A's row;
 *   4. pharmacist A acting on pharmacy B's refill row → 403 (cross-tenant);
 *   5. suspending A's membership → the SAME token gets 403 immediately;
 *   6. reactivating → 200 again; removing → 403 again;
 *   7. the owner membership cannot be suspended or removed (409);
 *   8. a role outside the pharmacy vocabulary is rejected (400);
 *   9. audit rows exist for add / suspend / status_change / remove.
 *
 * Fixture SQL (pharmacist profiles, pharmacies, the backfill-mirroring org
 * rows and links, one patient + refill per pharmacy) exists ONLY inside this
 * throwaway-DB harness — never a migration, never a real database. The
 * behaviors under test (provisioning, membership management, scoping) run
 * through the real API over HTTP.
 */
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import bcrypt from 'bcrypt';
import pg from 'pg';

const PORT = Number(process.env.E2E_PORT || 3999);
const BASE = `http://127.0.0.1:${PORT}`;
const ADMIN_PASSWORD = 'Adm1n-Bootstrap!';
const PHARMACIST_PASSWORD = 'Ph4rmacy-Member!';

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
  await client.query(`DELETE FROM auth.users WHERE email LIKE 'ops012-%'`);

  // Bootstrap admin (throwaway DB only).
  const adminId = crypto.randomUUID();
  const adminSalt = crypto.randomBytes(16).toString('hex');
  const adminHash = await bcrypt.hash(ADMIN_PASSWORD + adminSalt, 12);
  await client.query(
    `INSERT INTO auth.users (user_id, email, phone_number, password_hash, salt, role, status)
     VALUES ($1, $2, $3, $4, $5, 'admin', 'active')`,
    [adminId, 'ops012-admin@e2e.invalid', '+989120000020', adminHash, adminSalt],
  );

  await startServer();
  console.log('  [setup] server is up');

  const adminLogin = await login('ops012-admin@e2e.invalid', ADMIN_PASSWORD);
  ok('admin login → 200', adminLogin.status === 200, `got ${adminLogin.status}`);
  const adminToken = adminLogin.body.access_token;

  // Two member pharmacists provisioned through the REAL API (OPS-010 chain).
  const pharmacists = {};
  for (const side of ['a', 'b']) {
    const created = await api(adminToken, 'POST', '/admin/users', {
      email: `ops012-ph-${side}@e2e.invalid`,
      phone_number: side === 'a' ? '+989120000021' : '+989120000022',
      password: PHARMACIST_PASSWORD,
    password_confirmation: PHARMACIST_PASSWORD,
    first_name: 'Ops',
    last_name: 'Staff',
      role: 'pharmacist',
    });
    ok(`pharmacist ${side.toUpperCase()} provisioned via API → 201`, created.status === 201, `got ${created.status}`);
    pharmacists[side] = { user_id: created.body.user_id };
  }

  // Fixture layer (throwaway DB): pharmacist profiles, pharmacies A/B, the
  // org rows mirroring the OPS-012 backfill (org_id = pharmacy_id), the org
  // links, and one PENDING refill per pharmacy.
  const patientId = crypto.randomUUID();
  await client.query(
    `INSERT INTO user_profiles.patients (patient_id, first_name, last_name, preferred_language, timezone, status)
     VALUES ($1, 'E2E', 'Patient', 'fa', 'Asia/Tehran', 'active')`,
    [patientId],
  );
  const meds = {};
  for (const side of ['a', 'b']) {
    const prof = (
      await client.query(
        `INSERT INTO user_profiles.pharmacists (user_id, first_name, last_name, license_number)
         VALUES ($1, 'Side', $2, $3) RETURNING pharmacist_id`,
        [pharmacists[side].user_id, side.toUpperCase(), `LIC-${side.toUpperCase()}-012`],
      )
    ).rows[0];
    pharmacists[side].pharmacist_id = prof.pharmacist_id;

    const pharmacy = (
      await client.query(
        `INSERT INTO pharmacy.pharmacies (owner_pharmacist_id, name, license_number)
         VALUES ($1, $2, $3) RETURNING pharmacy_id`,
        [prof.pharmacist_id, `YARA Pharmacy ${side.toUpperCase()} (e2e)`, `PH-LIC-${side.toUpperCase()}`],
      )
    ).rows[0];
    pharmacists[side].pharmacy_id = pharmacy.pharmacy_id;

    // Mirror the OPS-012 backfill exactly: org_id = pharmacy_id + owner member.
    // The owner is a SEPARATE fixture identity so the API-provisioned
    // pharmacist under test is a pure STAFF member (the tiering the test
    // needs: staff member loses access on suspension — no owner fallback).
    const ownerId = crypto.randomUUID();
    await client.query(
      `INSERT INTO auth.users (user_id, phone_number, role, status) VALUES ($1, $2, 'pharmacist', 'active')`,
      [ownerId, side === 'a' ? '+989120000023' : '+989120000024'],
    );
    const ownerProf = (
      await client.query(
        `INSERT INTO user_profiles.pharmacists (user_id, first_name, last_name, license_number)
         VALUES ($1, 'Owner', $2, $3) RETURNING pharmacist_id`,
        [ownerId, side.toUpperCase(), `OWN-LIC-${side.toUpperCase()}-012`],
      )
    ).rows[0];
    await client.query(
      `UPDATE pharmacy.pharmacies SET owner_pharmacist_id = $1 WHERE pharmacy_id = $2`,
      [ownerProf.pharmacist_id, pharmacy.pharmacy_id],
    );
    await client.query(
      `INSERT INTO organization.organization (org_id, kind, name, status) VALUES ($1, 'pharmacy', $2, 'active')`,
      [pharmacy.pharmacy_id, `YARA Pharmacy ${side.toUpperCase()} (e2e)`],
    );
    await client.query(
      `UPDATE pharmacy.pharmacies SET organization_id = $1 WHERE pharmacy_id = $1`,
      [pharmacy.pharmacy_id],
    );
    await client.query(
      `INSERT INTO organization.organization_member (organization_id, user_id, role_in_org, status, invited_by)
       VALUES ($1, $2, 'owner', 'active', $2)`,
      [pharmacy.pharmacy_id, ownerId],
    );

    const med = (
      await client.query(
        `INSERT INTO medication.patient_medications (patient_id, custom_name) VALUES ($1, 'e2e med') RETURNING patient_medication_id`,
        [patientId],
      )
    ).rows[0];
    const refill = (
      await client.query(
        `INSERT INTO pharmacy.refill_requests (patient_id, patient_medication_id, pharmacy_id, status)
         VALUES ($1, $2, $3, 'PENDING') RETURNING id`,
        [patientId, med.patient_medication_id, pharmacy.pharmacy_id],
      )
    ).rows[0];
    pharmacists[side].refill_id = refill.id;
  }
  console.log('  [setup] pharmacies A/B + refills + backfill-mirroring orgs in place');

  // Real API: add A and B as STAFF members (they are owners of nothing —
  // their pharmacies are owned by their own pharmacist identity, but the
  // scope under test is the membership; owners below are separate fixtures).
  const memberships = {};
  for (const side of ['a', 'b']) {
    const added = await api(adminToken, 'POST', `/admin/organizations/${pharmacists[side].pharmacy_id}/members`, {
      user_id: pharmacists[side].user_id,
      role_in_org: 'staff',
    });
    ok(`pharmacist ${side.toUpperCase()} added as STAFF member via API → 201`, added.status === 201, `got ${added.status}`);
    memberships[side] = added.body.member_id;
  }

  // Negative: a role outside the pharmacy vocabulary is rejected.
  const badRole = await api(adminToken, 'POST', `/admin/organizations/${pharmacists.a.pharmacy_id}/members`, {
    user_id: adminId,
    role_in_org: 'agent',
  });
  ok("role 'agent' on a pharmacy org → 400 (vocabulary fail-closed)", badRole.status === 400, `got ${badRole.status}`);

  // Login as pharmacist A and read the refill list — membership scope.
  const aLogin = await login('ops012-ph-a@e2e.invalid', PHARMACIST_PASSWORD);
  ok('pharmacist A login → 200', aLogin.status === 200, `got ${aLogin.status}`);
  const aToken = aLogin.body.access_token;

  const list = await api(aToken, 'GET', '/pharmacist/refills');
  ok('pharmacist A refill list → 200 (membership-derived scope)', list.status === 200, `got ${list.status}`);
  const ids = (list.body.data ?? []).map((r) => r.id);
  ok('list contains ONLY pharmacy A refills', ids.includes(pharmacists.a.refill_id) && !ids.includes(pharmacists.b.refill_id), JSON.stringify(ids));

  // Cross-tenant attempt: A acts on B's refill row.
  const cross = await api(aToken, 'POST', `/pharmacist/refills/${pharmacists.b.refill_id}/approve`);
  ok("pharmacist A approves pharmacy B's refill → 403 (IDOR denied)", cross.status === 403, `got ${cross.status}`);

  // Suspend A's membership — the same token loses access immediately.
  const suspend = await api(adminToken, 'PATCH', `/admin/organizations/${pharmacists.a.pharmacy_id}/members/${memberships.a}/status`, {
    status: 'suspended',
    reason: 'e2e policy suspension',
  });
  ok('suspend membership A → 200', suspend.status === 200, `got ${suspend.status}`);
  const deniedList = await api(aToken, 'GET', '/pharmacist/refills');
  ok('suspended member → 403 immediately (same token, zero access)', deniedList.status === 403, `got ${deniedList.status}`);

  // Reactivate → access returns. Remove → access gone again.
  const reactivate = await api(adminToken, 'PATCH', `/admin/organizations/${pharmacists.a.pharmacy_id}/members/${memberships.a}/status`, {
    status: 'active',
  });
  ok('reactivate membership A → 200', reactivate.status === 200, `got ${reactivate.status}`);
  const backList = await api(aToken, 'GET', '/pharmacist/refills');
  ok('reactivated member → 200 again', backList.status === 200, `got ${backList.status}`);

  const removed = await api(adminToken, 'DELETE', `/admin/organizations/${pharmacists.a.pharmacy_id}/members/${memberships.a}`);
  ok('remove membership A → 200 (ended_at stamped)', removed.status === 200 && removed.body.ended_at !== null, `got ${removed.status}`);
  const afterRemove = await api(aToken, 'GET', '/pharmacist/refills');
  ok('removed member → 403 (no cache, ended_at honored)', afterRemove.status === 403, `got ${afterRemove.status}`);

  // The owner membership is not suspendable/removable through status flips.
  const ownerRows = await client.query(
    `SELECT member_id FROM organization.organization_member WHERE organization_id = $1 AND role_in_org = 'owner'`,
    [pharmacists.a.pharmacy_id],
  );
  const ownerMemberId = ownerRows.rows[0].member_id;
  const suspendOwner = await api(adminToken, 'PATCH', `/admin/organizations/${pharmacists.a.pharmacy_id}/members/${ownerMemberId}/status`, {
    status: 'suspended',
    reason: 'e2e policy suspension',
  });
  ok('suspending the owner membership → 409', suspendOwner.status === 409, `got ${suspendOwner.status}`);
  const removeOwner = await api(adminToken, 'DELETE', `/admin/organizations/${pharmacists.a.pharmacy_id}/members/${ownerMemberId}`);
  ok('removing the owner membership → 409', removeOwner.status === 409, `got ${removeOwner.status}`);

  // Audit rows for the lifecycle.
  const audits = await client.query(
    `SELECT action, count(*)::int AS n FROM audit.medical_audit_log
      WHERE action LIKE 'organization.%' GROUP BY action`,
  );
  const byAction = Object.fromEntries(audits.rows.map((r) => [r.action, r.n]));
  ok('audit: organization.member.add rows present', (byAction['organization.member.add'] ?? 0) >= 2, JSON.stringify(byAction));
  ok('audit: suspend + status_change rows present',
    (byAction['organization.member.suspend'] ?? 0) === 1 && (byAction['organization.member.status_change'] ?? 0) === 1);
  ok('audit: remove row present', (byAction['organization.member.remove'] ?? 0) === 1);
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
    ? '\nOPS-012-E2E: PASS (all steps green)'
    : `\nOPS-012-E2E: FAIL (${failures} step(s) failed${errored ? ' + harness error' : ''})`,
);
process.exit(failures === 0 && !errored ? 0 : 1);
