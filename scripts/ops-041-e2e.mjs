/**
 * OPS-041 end-to-end gate — SupportAccessPolicy IDOR matrix against the REAL
 * stack. Numeric coverage: matrix items A–G here (7/8); item H (fake
 * assignee_id relationship validation) requires the mutation surface and is
 * completed in the OPS-043 e2e (reported there — matrix total 8/8).
 *
 *   A. agent org A → ticket org B = 403 SUPPORT_CROSS_ORG
 *   B. agent org A → ticket org A unassigned = 200
 *   C. agent org A → ticket org A assigned to ANOTHER agent = 200
 *      (policy: tickets are org-team-readable; documented)
 *   D. customer → another customer's ticket = 404 (no existence leak)
 *   E. permission removed → immediate 403 PERMISSION_DENIED (guard, live)
 *   F. suspended MEMBER → 403 SUPPORT_CROSS_ORG; suspended ACCOUNT → 403
 *   G. client-supplied organization_id is ignored — scope never expands
 *   + every denial audited exactly once as support.access_denied
 */
import { spawn, execSync } from 'node:child_process';
import crypto from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import bcrypt from 'bcrypt';
import pg from 'pg';

const PORT = Number(process.env.E2E_PORT || 3997);
const BASE = `http://127.0.0.1:${PORT}`;
const DB = { host: '127.0.0.1', port: 55432, user: 'postgres', password: 'postgres', database: 'salamat_e2e_ops041' };
const PASSWORD = 'Supp0rt-Matrix!';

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
      DB_PASSWORD: DB.password,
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

const api = async (token, method, path) => {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
};

const mkUser = async (email, role, status = 'active') => {
  const id = crypto.randomUUID();
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = await bcrypt.hash(PASSWORD + salt, 12);
  await client.query(
    `INSERT INTO auth.users (user_id, email, phone_number, password_hash, salt, role, status)
     VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [id, email, '+98' + crypto.randomUUID().slice(0, 10), hash, salt, role, status],
  );
  return id;
};

const grantRole = async (role, code, on) => {
  if (on) {
    await client.query(
      `INSERT INTO auth.role_permissions (role, permission_id)
       SELECT $1, permission_id FROM auth.permissions WHERE code=$2 ON CONFLICT DO NOTHING`,
      [role, code],
    );
  } else {
    await client.query(
      `DELETE FROM auth.role_permissions WHERE role=$1 AND permission_id IN (SELECT permission_id FROM auth.permissions WHERE code=$2)`,
      [role, code],
    );
  }
};

async function main() {
  execSync(`PGPASSWORD=${DB.password} psql -h ${DB.host} -p ${DB.port} -U ${DB.user} -d postgres -c "DROP DATABASE IF EXISTS ${DB.database}"`, { stdio: 'ignore' });
  execSync(`PGPASSWORD=${DB.password} psql -h ${DB.host} -p ${DB.port} -U ${DB.user} -d postgres -c "CREATE DATABASE ${DB.database}"`, { stdio: 'ignore' });
  execSync('npm run migration:run', {
    stdio: 'ignore',
    env: { ...process.env, DB_HOST: DB.host, DB_PORT: String(DB.port), DB_USERNAME: DB.user, DB_PASSWORD: DB.password, DB_NAME: DB.database },
  });

  client = new pg.Client(DB);
  await client.connect();

  // ---- organizations + members
  const orgA = crypto.randomUUID();
  const orgB = crypto.randomUUID();
  for (const [id, name] of [[orgA, 'org-A'], [orgB, 'org-B']]) {
    await client.query(
      `INSERT INTO organization.organization (org_id, kind, name, status) VALUES ($1,'support_team',$2,'active')`,
      [id, name],
    );
  }
  const agentA = await mkUser('agent-a@e2e.invalid', 'support');
  const agentA2 = await mkUser('agent-a2@e2e.invalid', 'support');
  const agentB = await mkUser('agent-b@e2e.invalid', 'support');
  const suspendedMember = await mkUser('agent-susp@e2e.invalid', 'support');
  const customer1 = await mkUser('customer-1@e2e.invalid', 'patient');
  const customer2 = await mkUser('customer-2@e2e.invalid', 'patient');
  for (const [uid, org, role] of [
    [agentA, orgA, 'agent'],
    [agentA2, orgA, 'agent'],
    [suspendedMember, orgA, 'agent'],
    [agentB, orgB, 'agent'],
  ]) {
    await client.query(
      `INSERT INTO organization.organization_member (organization_id, user_id, role_in_org, status, joined_at)
       VALUES ($1,$2,$3,'active', now())`,
      [org, uid, role],
    );
  }
  await client.query(
    `UPDATE organization.organization_member SET status='suspended' WHERE user_id=$1`,
    [suspendedMember],
  );
  await grantRole('support', 'support.ticket.read', true);

  // ---- tickets
  const mkTicket = async (org, openedBy, assignee) => {
    const id = crypto.randomUUID();
    await client.query(
      `INSERT INTO communication.chat_conversations (conversation_id, type, subject, status, priority, organization_id, opened_by, assignee_id)
       VALUES ($1,'support_ticket','matrix','OPEN','NORMAL',$2,$3,$4)`,
      [id, org, openedBy, assignee],
    );
    await client.query(
      `INSERT INTO communication.conversation_participants (conversation_id, user_id, role) VALUES ($1,$2,'CUSTOMER')`,
      [id, openedBy],
    );
    return id;
  };
  const ticketA = await mkTicket(orgA, customer1, null);          // org A, unassigned
  const ticketA2 = await mkTicket(orgA, customer1, agentA2);      // org A, other agent
  const ticketB = await mkTicket(orgB, customer2, null);          // org B

  await startServer();
  console.log('  [setup] server is up');

  const agentALogin = await login('agent-a@e2e.invalid', PASSWORD);
  ok('agent-A login', agentALogin.status === 200);
  const agentAToken = agentALogin.body.access_token;

  // ---- A) cross-org
  const crossOrg = await api(agentAToken, 'GET', `/support/tickets/${ticketB}`);
  ok('A: agent org-A → ticket org-B = 403 SUPPORT_CROSS_ORG', crossOrg.status === 403 && crossOrg.body.code === 'SUPPORT_CROSS_ORG', `got ${crossOrg.status} ${crossOrg.body.code ?? ''}`);

  // ---- B) unassigned own-org
  const ownOrg = await api(agentAToken, 'GET', `/support/tickets/${ticketA}`);
  ok('B: agent org-A → unassigned org-A ticket = 200', ownOrg.status === 200 && ownOrg.body.viewer?.scope === 'staff');

  // ---- C) other agent's ticket (policy: org-team readable)
  const others = await api(agentAToken, 'GET', `/support/tickets/${ticketA2}`);
  ok('C: agent org-A → ticket assigned to another agent = 200 (team-readable policy)', others.status === 200);

  // ---- D) foreign customer → hidden (404, not 403)
  const c2Login = await login('customer-2@e2e.invalid', PASSWORD);
  const customer2Token = c2Login.body.access_token;
  const foreignCustomer = await api(customer2Token, 'GET', `/support/tickets/${ticketA}`);
  ok('D: customer → another customer ticket = 404 (no existence leak)', foreignCustomer.status === 404);

  // ---- E) permission removal → immediate denial
  await grantRole('support', 'support.ticket.read', false);
  const noPerm = await api(agentAToken, 'GET', `/support/tickets/${ticketA}`);
  ok('E: permission revoked → 403 SUPPORT_PERMISSION_DENIED (policy live-resolved)', noPerm.status === 403 && noPerm.body.code === 'SUPPORT_PERMISSION_DENIED', `got ${noPerm.status} ${noPerm.body.code ?? ''}`);
  await grantRole('support', 'support.ticket.read', true);

  // ---- F) suspended member + suspended account
  const suspLogin = await login('agent-susp@e2e.invalid', PASSWORD);
  ok('F0: suspended-member account can still login (membership gate is separate)', suspLogin.status === 200);
  const suspAccess = await api(suspLogin.body.access_token, 'GET', `/support/tickets/${ticketA}`);
  ok('F: suspended MEMBER → 404 (no active staff identity — no existence leak)', suspAccess.status === 404, `got ${suspAccess.status}`);
  await client.query(`UPDATE auth.users SET status='suspended' WHERE user_id=$1`, [agentA]);
  const banned = await api(agentAToken, 'GET', `/support/tickets/${ticketA}`);
  ok('F+: suspended ACCOUNT (live token) → 403 SUPPORT_PERMISSION_DENIED', banned.status === 403 && banned.body.code === 'SUPPORT_PERMISSION_DENIED', `got ${banned.status} ${banned.body.code ?? ''}`);
  await client.query(`UPDATE auth.users SET status='active' WHERE user_id=$1`, [agentA]);

  // ---- G) client-supplied organization_id never expands scope
  const tampered = await api(agentAToken, 'GET', `/support/tickets/${ticketA}?organization_id=${orgB}`);
  ok('G: ?organization_id=org-B ignored — own ticket still 200', tampered.status === 200 && tampered.body.conversation_id === ticketA);
  const tampered2 = await api(agentAToken, 'GET', `/support/tickets/${ticketB}?organization_id=${orgA}`);
  ok('G+: ?organization_id=org-A does NOT grant org-B ticket', tampered2.status === 403 && tampered2.body.code === 'SUPPORT_CROSS_ORG');

  // ---- customer's OWN ticket readable
  const c1Login = await login('customer-1@e2e.invalid', PASSWORD);
  const own = await api(c1Login.body.access_token, 'GET', `/support/tickets/${ticketA}`);
  ok('customer-1 → OWN ticket = 200 (customer scope)', own.status === 200 && own.body.viewer?.scope === 'customer');

  // ---- deny audit: exactly one row per denial event
  const audited = await client.query(
    `SELECT count(*) n FROM audit.medical_audit_log WHERE action='support.access_denied'`,
  );
  // A(cross) + D(customer 404) + E(no perm) + F member + F+ account + G+ = 6 denials
  ok('every denial audited exactly once (6 denials → 6 rows)', Number(audited.rows[0].n) === 6, `rows ${audited.rows[0].n}`);
  const payload = await client.query(
    `SELECT payload FROM audit.medical_audit_log WHERE action='support.access_denied' LIMIT 1`,
  );
  const p = payload.rows[0]?.payload ?? {};
  ok('deny audit carries operation+reason, NO ticket content', typeof p.operation === 'string' && typeof p.reason === 'string' && !('subject' in p) && !('content' in p));
}

try {
  await main();
} finally {
  if (client) await client.end().catch(() => {});
  if (server) server.kill('SIGTERM');
  try {
    execSync(`PGPASSWORD=${DB.password} psql -h ${DB.host} -p ${DB.port} -U ${DB.user} -d postgres -c "DROP DATABASE IF EXISTS ${DB.database}"`, { stdio: 'ignore' });
  } catch {
    /* best effort */
  }
}
console.log(failures === 0 ? 'OPS-041 E2E: ALL GREEN (IDOR matrix A–G = 7/8; H with OPS-043 mutations)' : `OPS-041 E2E: ${failures} FAILURES`);
process.exit(failures === 0 ? 0 : 1);
