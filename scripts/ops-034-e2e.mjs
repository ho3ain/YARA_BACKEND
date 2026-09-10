/**
 * OPS-034 end-to-end gate — admin rosters + verification data against the
 * REAL stack (real rows only; every assertion is SQL-equivalent):
 *
 *   1. orgs.read revoked → GET /admin/organizations | /admin/pharmacies |
 *      /admin/doctors → 403 PERMISSION_DENIED (backend guard, not UI);
 *   2. permission SPLIT: org.member.manage WITHOUT orgs.read still creates an
 *      organization (201) but cannot LIST (403) — read ≠ manage;
 *   3. orgs.read granted → paginated rosters (page1=20/total 25, page2=5),
 *      exact q/kind filters, invalid enum → 400;
 *   4. pharmacies roster: exact verification_status/active/has_branch filters
 *      and REAL aggregate counts (branch_count, PENDING refill count) equal to
 *      the equivalent SQL;
 *   5. doctors roster: work data only — email/phone keys ABSENT, exact
 *      verification_status filter, account_status reflects auth.users.status;
 *   6. truthful empty states (q that matches nothing → total 0, items []).
 */
import { spawn, execSync } from 'node:child_process';
import crypto from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import bcrypt from 'bcrypt';
import pg from 'pg';

const PORT = Number(process.env.E2E_PORT || 3997);
const BASE = `http://127.0.0.1:${PORT}`;
const DB = { host: '127.0.0.1', port: 55432, user: 'postgres', database: 'salamat_e2e_ops034' };
const ADMIN_PASSWORD = 'Adm1n-Roster!';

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

const mkUser = async (email, phone, role, status = 'active') => {
  const id = crypto.randomUUID();
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = await bcrypt.hash(ADMIN_PASSWORD + salt, 12);
  await client.query(
    `INSERT INTO auth.users (user_id, email, phone_number, password_hash, salt, role, status)
     VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [id, email, phone, hash, salt, role, status],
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

  // ---- admin
  await mkUser('ops034-admin@e2e.invalid', '+989170000701', 'admin');

  // ---- 25 organizations (13 pharmacy / 6 support_team / 6 clinic)
  for (let i = 1; i <= 25; i += 1) {
    const kind = i <= 13 ? 'pharmacy' : i <= 19 ? 'support_team' : 'clinic';
    await client.query(
      `INSERT INTO organization.organization (org_id, kind, name, status)
       VALUES ($1,$2,$3,'active')`,
      [crypto.randomUUID(), kind, `ops034-org-${String(i).padStart(2, '0')}`],
    );
  }

  // ---- patient + medication chain (for real PENDING refills)
  const patientUid = await mkUser('ops034-patient@e2e.invalid', '+989170000702', 'patient');
  const profilePatientId = crypto.randomUUID();
  await client.query(
    `INSERT INTO user_profiles.patients (patient_id, user_id, first_name, last_name) VALUES ($1,$2,'P','T')`,
    [profilePatientId, patientUid],
  );
  const pmedIds = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
  for (const pmed of pmedIds) {
    const med = crypto.randomUUID();
    await client.query(`INSERT INTO medication.medications (medication_id, name) VALUES ($1,$2)`, [med, 'ops034-med']);
    await client.query(
      `INSERT INTO medication.patient_medications (patient_medication_id, patient_id, medication_id, custom_name)
       VALUES ($1,$2,$3,'ops034-med')`,
      [pmed, profilePatientId, med],
    );
  }

  // ---- pharmacist owner + 3 pharmacies with branches + REAL refills
  const ownerUid = await mkUser('ops034-owner@e2e.invalid', '+989170000703', 'pharmacist');
  const ownerPid = crypto.randomUUID();
  await client.query(
    `INSERT INTO user_profiles.pharmacists (pharmacist_id, user_id, first_name, last_name, license_number)
     VALUES ($1,$2,'O','W','PR-OPS034')`,
    [ownerPid, ownerUid],
  );
  const phA = crypto.randomUUID();
  const phB = crypto.randomUUID();
  const phC = crypto.randomUUID();
  await client.query(
    `INSERT INTO pharmacy.pharmacies (pharmacy_id, owner_pharmacist_id, name, license_number, is_active, verification_status)
     VALUES ($1,$2,'ops034-pharmacy-A','PH-A',true,'PENDING')`, [phA, ownerPid]);
  await client.query(
    `INSERT INTO pharmacy.pharmacies (pharmacy_id, owner_pharmacist_id, name, license_number, is_active, verification_status)
     VALUES ($1,$2,'ops034-pharmacy-B','PH-B',false,'APPROVED')`, [phB, ownerPid]);
  await client.query(
    `INSERT INTO pharmacy.pharmacies (pharmacy_id, owner_pharmacist_id, name, license_number, is_active, verification_status)
     VALUES ($1,$2,'ops034-pharmacy-C','PH-C',true,'REJECTED')`, [phC, ownerPid]);

  for (const ph of [phA, phC]) {
    await client.query(
      `INSERT INTO pharmacy.pharmacy_branches (branch_id, pharmacy_id, branch_name, address) VALUES ($1,$2,$3,$4)`,
      [crypto.randomUUID(), ph, 'branch', 'addr'],
    );
  }
  await client.query(
    `INSERT INTO pharmacy.pharmacy_branches (branch_id, pharmacy_id, branch_name, address) VALUES ($1,$2,$3,$4)`,
    [crypto.randomUUID(), phA, 'branch-2', 'addr'],
  );

  // NOTE: only ONE PENDING refill per patient_medication (partial unique index).
  const refills = [
    [pmedIds[0], phA, 'PENDING'],
    [pmedIds[1], phA, 'PENDING'],
    [pmedIds[2], phA, 'FILLED'],
    [pmedIds[3], phB, 'PENDING'],
  ];
  for (const [pmed, ph, status] of refills) {
    await client.query(
      `INSERT INTO pharmacy.refill_requests (patient_id, patient_medication_id, pharmacy_id, status)
       VALUES ($1,$2,$3,$4)`,
      [profilePatientId, pmed, ph, status],
    );
  }

  // ---- 3 doctors (PENDING/APPROVED/REJECTED; middle one suspended account)
  const docSpecs = [
    ['ops034-d1@e2e.invalid', '+989170000711', 'D1', 'DocOne', 'PENDING', 'active'],
    ['ops034-d2@e2e.invalid', '+989170000712', 'D2', 'DocTwo', 'APPROVED', 'suspended'],
    ['ops034-d3@e2e.invalid', '+989170000713', 'D3', 'DocThree', 'REJECTED', 'active'],
  ];
  for (const [email, phone, first, last, vs, status] of docSpecs) {
    const uid = await mkUser(email, phone, 'doctor', status);
    await client.query(
      `INSERT INTO user_profiles.doctors (doctor_id, user_id, first_name, last_name, license_number, verification_status)
       VALUES ($1,$2,$3,$4,$5,$6)`,
      [crypto.randomUUID(), uid, first, last, 'LIC-' + first, vs],
    );
  }

  await startServer();
  console.log('  [setup] server is up');

  const adminLogin = await login('ops034-admin@e2e.invalid', ADMIN_PASSWORD);
  ok('admin login → 200', adminLogin.status === 200);
  const token = adminLogin.body.access_token;

  // ---- 1) orgs.read revoked → all three rosters 403 (backend evidence)
  await setGrant('orgs.read', false);
  for (const path of ['/admin/organizations', '/admin/pharmacies', '/admin/doctors']) {
    const res = await api(token, 'GET', path);
    ok(`orgs.read revoked → ${path} 403`, res.status === 403 && res.body.code === 'PERMISSION_DENIED', `got ${res.status}`);
  }

  // ---- 2) permission SPLIT: manage without read
  const created = await api(token, 'POST', '/admin/organizations', { kind: 'pharmacy', name: 'ops034-managed-org' });
  ok('org.member.manage WITHOUT orgs.read → POST /admin/organizations 201', created.status === 201, `got ${created.status}`);
  const managedOrgId = created.body?.org_id;
  const membersDenied = await api(token, 'GET', `/admin/organizations/${managedOrgId}/members`);
  ok('members read WITHOUT orgs.read → 403', membersDenied.status === 403, `got ${membersDenied.status}`);

  // ---- 3) grant → paginated + filtered org roster
  await setGrant('orgs.read', true);
  const page1 = await api(token, 'GET', '/admin/organizations?page=1&limit=20');
  ok(
    'organizations page1 limit20 → 20 items, total 26',
    page1.status === 200 && page1.body.total === 26 && page1.body.items === undefined && page1.body.organizations.length === 20 && page1.body.page === 1,
    `total ${page1.body?.total}`,
  );
  const page2 = await api(token, 'GET', '/admin/organizations?page=2&limit=20');
  ok('organizations page2 → 6 items', page2.status === 200 && page2.body.organizations.length === 6);
  const byKind = await api(token, 'GET', '/admin/organizations?kind=pharmacy&limit=100');
  ok('organizations kind=pharmacy → 14', byKind.status === 200 && byKind.body.total === 14, `total ${byKind.body?.total}`);
  const byQ = await api(token, 'GET', '/admin/organizations?q=ops034-org-0&limit=100');
  ok('organizations q=ops034-org-0 → 9 (org-01…org-09)', byQ.status === 200 && byQ.body.total === 9, `total ${byQ.body?.total}`);
  const badEnum = await api(token, 'GET', '/admin/organizations?kind=hospital');
  ok('organizations kind=hospital → 400 (validated enum)', badEnum.status === 400, `got ${badEnum.status}`);
  const members = await api(token, 'GET', `/admin/organizations/${managedOrgId}/members`);
  ok('members read WITH orgs.read → 200 empty', members.status === 200 && members.body.members.length === 0);

  // ---- 4) pharmacies roster: exact filters + REAL counts
  const phAll = await api(token, 'GET', '/admin/pharmacies?limit=100');
  ok('pharmacies → 3', phAll.status === 200 && phAll.body.total === 3);
  const rowA = phAll.body.pharmacies.find((p) => p.license_number === 'PH-A');
  const rowB = phAll.body.pharmacies.find((p) => p.license_number === 'PH-B');
  const rowC = phAll.body.pharmacies.find((p) => p.license_number === 'PH-C');
  ok('PH-A counts = SQL (branches 2, PENDING refills 2)', rowA?.branch_count === 2 && rowA?.active_refill_count === 2, `b ${rowA?.branch_count}/r ${rowA?.active_refill_count}`);
  ok('PH-B counts = SQL (branches 0, PENDING refills 1)', rowB?.branch_count === 0 && rowB?.active_refill_count === 1, `b ${rowB?.branch_count}/r ${rowB?.active_refill_count}`);
  ok('PH-C counts = SQL (branches 1, PENDING refills 0)', rowC?.branch_count === 1 && rowC?.active_refill_count === 0, `b ${rowC?.branch_count}/r ${rowC?.active_refill_count}`);

  const phPending = await api(token, 'GET', '/admin/pharmacies?verification_status=PENDING');
  ok('pharmacies verification_status=PENDING → exactly PH-A', phPending.status === 200 && phPending.body.total === 1 && phPending.body.pharmacies[0]?.license_number === 'PH-A');
  const phInactive = await api(token, 'GET', '/admin/pharmacies?active=false');
  ok('pharmacies active=false → exactly PH-B', phInactive.status === 200 && phInactive.body.total === 1 && phInactive.body.pharmacies[0]?.license_number === 'PH-B');
  const phNoBranch = await api(token, 'GET', '/admin/pharmacies?has_branch=false');
  ok('pharmacies has_branch=false → exactly PH-B', phNoBranch.status === 200 && phNoBranch.body.total === 1 && phNoBranch.body.pharmacies[0]?.license_number === 'PH-B');
  const phQ = await api(token, 'GET', '/admin/pharmacies?q=ops034-pharmacy');
  ok('pharmacies q → 3', phQ.status === 200 && phQ.body.total === 3);

  // ---- 5) doctors roster: work data only
  const docs = await api(token, 'GET', '/admin/doctors?limit=100');
  ok('doctors → 3', docs.status === 200 && docs.body.total === 3);
  const dKeys = JSON.stringify(docs.body.doctors);
  ok('doctors roster carries NO email/phone keys', !dKeys.includes('email') && !dKeys.includes('phone'));
  const docSuspended = docs.body.doctors.find((d) => d.license_number === 'LIC-D2');
  ok('suspended doctor account_status = suspended', docSuspended?.account_status === 'suspended', `${docSuspended?.account_status}`);
  const docRejected = await api(token, 'GET', '/admin/doctors?verification_status=REJECTED');
  ok('doctors verification_status=REJECTED → exactly D3', docRejected.status === 200 && docRejected.body.total === 1 && docRejected.body.doctors[0]?.last_name === 'DocThree');
  const docQ = await api(token, 'GET', '/admin/doctors?q=Doc');
  ok('doctors q=Doc → 3', docQ.status === 200 && docQ.body.total === 3);
  const docEscape = await api(token, 'GET', '/admin/doctors?q=Doc%25');
  ok('doctors q with escaped % → truthful 0', docEscape.status === 200 && docEscape.body.total === 0);

  // ---- 6) truthful empty everywhere
  const emptyOrgs = await api(token, 'GET', '/admin/organizations?q=zzz-no-such-org');
  const emptyDocs = await api(token, 'GET', '/admin/doctors?q=zzz-no-such-doc');
  ok(
    'empty searches are truthful (total 0, items [])',
    emptyOrgs.body.total === 0 && emptyOrgs.body.organizations.length === 0 && emptyDocs.body.total === 0 && emptyDocs.body.doctors.length === 0,
  );

  await setGrant('orgs.read', true);
}

try {
  await main();
} finally {
  if (client) await client.end().catch(() => {});
  if (server) server.kill('SIGTERM');
  try {
    execSync(`psql -h ${DB.host} -p ${DB.port} -U ${DB.user} -d postgres -c "DROP DATABASE IF EXISTS ${DB.database}"`, { stdio: 'ignore' });
  } catch {
    /* best effort */
  }
}
console.log(failures === 0 ? 'OPS-034 E2E: ALL GREEN' : `OPS-034 E2E: ${failures} FAILURES`);
process.exit(failures === 0 ? 0 : 1);
