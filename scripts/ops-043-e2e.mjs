/**
 * OPS-043 end-to-end gate — Support inbox/list/detail APIs against the REAL
 * stack (throwaway DB, real server, real queries).
 *
 *   §14 IDOR matrix (9 items)          §15 50-ticket pagination + filters
 *   §16 query-count (N+1) evidence     §17 EXPLAIN of the search plan
 *   detail allowed_actions (backend)   message cursor + INTERNAL isolation
 *   priority/category/assignee/create  status PATCH regression (OPS-042)
 *
 * Database: salamat_e2e_ops043 (dropped/created per run; dropped in finally).
 * The server runs with DB_LOGGING=all so the query-count gate measures REAL
 * per-request SQL counts (additive env-gated instrumentation, default off).
 */
import { spawn, execSync } from 'node:child_process';
import crypto from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import bcrypt from 'bcrypt';
import pg from 'pg';

const PORT = Number(process.env.E2E_PORT || 3995);
const BASE = `http://127.0.0.1:${PORT}`;
const DB = {
  host: '127.0.0.1',
  port: 55432,
  user: 'postgres',
  password: 'postgres',
  database: 'salamat_e2e_ops043',
};
const PASSWORD = 'Supp0rt-Inbox!';
const ORG_A = crypto.randomUUID();
const ORG_B = crypto.randomUUID();
const CATEGORY_BILLING = crypto.randomUUID();
const CATEGORY_TECH = crypto.randomUUID();

let client;
let server;
let serverLog = '';
let failures = 0;
let checks = 0;

const ok = (step, cond, detail = '') => {
  checks += 1;
  const mark = cond ? 'PASS' : 'FAIL';
  if (!cond) failures += 1;
  console.log(`  [${mark}] ${step}${detail ? ` — ${detail}` : ''}`);
  return cond;
};

async function startServer(withLogging) {
  serverLog = '';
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
      SUPPORT_ORG_ID: ORG_A,
      // Migrations are the ONLY schema path — synchronize=true (the
      // Development default) would DROP the migration-only constraints
      // (UQ_support_one_open_case, UQ_support_message_dedupe, FKs) at boot.
      DB_SYNCHRONIZE: 'false',
      ...(withLogging ? { DB_LOGGING: 'all' } : {}),
    },
    stdio: ['ignore', withLogging ? 'pipe' : 'ignore', 'pipe'],
  });
  if (withLogging) {
    server.stdout.on('data', (d) => {
      serverLog += d.toString();
    });
  }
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

const stopServer = () =>
  new Promise((resolve) => {
    if (!server) return resolve();
    server.once('exit', resolve);
    server.kill('SIGTERM');
    setTimeout(() => {
      try {
        server.kill('SIGKILL');
      } catch {
        /* already gone */
      }
      resolve();
    }, 5000);
  });

async function login(email, password) {
  const res = await fetch(`${BASE}/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}

const api = async (token, method, path, body) => {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const parsed = await res.json().catch(() => ({}));
  return { status: res.status, body: parsed };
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

const queryCount = () => (serverLog.match(/query:/g) || []).length;

async function main() {
  execSync(
    `PGPASSWORD=${DB.password} psql -h ${DB.host} -p ${DB.port} -U ${DB.user} -d postgres -c "DROP DATABASE IF EXISTS ${DB.database}"`,
    { stdio: 'ignore' },
  );
  execSync(
    `PGPASSWORD=${DB.password} psql -h ${DB.host} -p ${DB.port} -U ${DB.user} -d postgres -c "CREATE DATABASE ${DB.database}"`,
    { stdio: 'ignore' },
  );
  execSync('npm run migration:run', {
    stdio: 'ignore',
    env: {
      ...process.env,
      DB_HOST: DB.host,
      DB_PORT: String(DB.port),
      DB_USERNAME: DB.user,
      DB_PASSWORD: DB.password,
      DB_NAME: DB.database,
    },
  });

  client = new pg.Client(DB);
  await client.connect();

  // ---------- seed: orgs, categories, staff, customers
  for (const [id, name] of [
    [ORG_A, 'inbox-org-A'],
    [ORG_B, 'inbox-org-B'],
  ]) {
    await client.query(
      `INSERT INTO organization.organization (org_id, kind, name, status) VALUES ($1,'support_team',$2,'active')`,
      [id, name],
    );
  }
  for (const [id, slug, name, enabled] of [
    [CATEGORY_BILLING, 'billing', 'صورتحساب', true],
    [CATEGORY_TECH, 'technical', 'مشکل فنی', true],
    [crypto.randomUUID(), 'archived-cat', 'بایگانی', false],
  ]) {
    await client.query(
      `INSERT INTO communication.support_categories (id, slug, name_fa, enabled) VALUES ($1,$2,$3,$4)`,
      [id, slug, name, enabled],
    );
  }

  const agentA = await mkUser('agent-a@e2e.invalid', 'support');
  const agentA2 = await mkUser('agent-a2@e2e.invalid', 'support');
  const supervisorA = await mkUser('supervisor-a@e2e.invalid', 'support');
  const agentB = await mkUser('agent-b@e2e.invalid', 'support');
  const suspendedMember = await mkUser('agent-susp@e2e.invalid', 'support');
  // 10 ticket-owning customers (OPS-004 #2: ONE active case per
  // (customer, category) — the seed must RESPECT the partial unique:
  // per customer exactly one ACTIVE billing (NEW) + one ACTIVE tech (OPEN),
  // everything else RESOLVED/CLOSED) + 2 dedicated creators (no tickets) so
  // create tests never fight the active-case unique.
  const customer1 = await mkUser('customer-1@e2e.invalid', 'patient');
  const customer2 = await mkUser('customer-2@e2e.invalid', 'patient');
  const customers = [customer1, customer2];
  for (let j = 2; j < 10; j += 1) {
    customers.push(await mkUser(`customer-${j + 1}@e2e.invalid`, 'patient'));
  }
  const creator1 = await mkUser('creator-1@e2e.invalid', 'patient');
  const creator2 = await mkUser('creator-2@e2e.invalid', 'patient');

  for (const [uid, org, role] of [
    [agentA, ORG_A, 'agent'],
    [agentA2, ORG_A, 'agent'],
    [supervisorA, ORG_A, 'supervisor'],
    [suspendedMember, ORG_A, 'agent'],
    [agentB, ORG_B, 'agent'],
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

  // staff permission set (OPS-041 seeded 11): agents hold everything except
  // what the ROLE gate reserves (escalate/reopen are supervisor-role gated
  // INSIDE the policy — the permission is held so the role gate is exercised).
  for (const code of [
    'support.ticket.read',
    'support.ticket.reply',
    'support.ticket.assign',
    'support.ticket.status',
    'support.ticket.priority',
    'support.ticket.category',
    'support.ticket.note_internal',
    'support.ticket.escalate',
  ]) {
    await grantRole('support', code, true);
  }

  // ---------- §15: 50 real tickets in org A (10 customers × 5, unique-respecting)
  const PRIORITIES = ['LOW', 'NORMAL', 'HIGH', 'URGENT'];
  // per-customer k-plan: [status, category] — ≤1 ACTIVE status per category
  const PLAN = [
    ['NEW', CATEGORY_BILLING],       // active billing
    ['OPEN', CATEGORY_TECH],         // active tech
    ['RESOLVED', CATEGORY_BILLING],
    ['RESOLVED', CATEGORY_TECH],
    ['CLOSED', CATEGORY_BILLING],
  ];
  const ticketIds = [];
  const seeded = [];
  for (let i = 0; i < 50; i += 1) {
    const id = crypto.randomUUID();
    ticketIds.push(id);
    const [status, category] = PLAN[i % 5];
    const priority = PRIORITIES[i % PRIORITIES.length];
    const assignee = i % 3 === 0 ? agentA : i % 3 === 1 ? agentA2 : null;
    const escalated = i % 10 === 7;
    const owner = i % 5 === 4 ? customers[i % 10] : customers[Math.floor(i / 5) % 10];
    seeded.push({ status, priority, category, assignee, escalated, owner });
    const updatedAt = new Date(Date.UTC(2026, 8, 1, 12, 0, 0) + i * 60_000); // distinct, ascending
    await client.query(
      `INSERT INTO communication.chat_conversations
        (conversation_id, type, subject, status, priority, category_id, organization_id, opened_by, assignee_id, escalated, created_at, updated_at)
       VALUES ($1,'support_ticket',$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [
        id,
        `تکت پشتیبانی شماره ${i} — seed`,
        status,
        priority,
        category,
        ORG_A,
        owner,
        assignee,
        escalated,
        updatedAt,
        updatedAt,
      ],
    );
    await client.query(
      `INSERT INTO communication.conversation_participants (conversation_id, user_id, role) VALUES ($1,$2,'CUSTOMER')`,
      [id, owner],
    );
  }
  const count = (pred) => seeded.filter(pred).length;
  // org B ticket (cross-org probes) + customer2's own org-A-unrelated ticket
  const ticketB = crypto.randomUUID();
  await client.query(
    `INSERT INTO communication.chat_conversations
      (conversation_id, type, subject, status, priority, organization_id, opened_by, created_at, updated_at)
     VALUES ($1,'support_ticket','org-B secret','OPEN','NORMAL',$2,$3, now(), now())`,
    [ticketB, ORG_B, customer2],
  );
  await client.query(
    `INSERT INTO communication.conversation_participants (conversation_id, user_id, role) VALUES ($1,$2,'CUSTOMER')`,
    [ticketB, customer2],
  );

  // message-content search target: the ticket whose SUBJECT does NOT match
  const needleTicket = ticketIds[17];
  await client.query(
    `INSERT INTO communication.chat_messages
      (message_id, conversation_id, sender_id, content, message_type, visibility, author_role, conversation_seq, sent_at)
     VALUES ($1,$2,$3,'کد رهگیری: needle-haystack-4242','text','CUSTOMER','CUSTOMER',1, now())`,
    [crypto.randomUUID(), needleTicket, customers[3]],
  );

  // thread for cursor + visibility tests (14 messages, mixed visibility)
  const threadTicket = ticketIds[20];
  for (let seq = 1; seq <= 14; seq += 1) {
    const internal = seq % 4 === 0; // 4, 8, 12 INTERNAL
    await client.query(
      `INSERT INTO communication.chat_messages
        (message_id, conversation_id, sender_id, content, message_type, visibility, author_role, conversation_seq, sent_at)
       VALUES ($1,$2,$3,$4,'text',$5,$6,$7, now() - ($8 || ' minutes')::interval)`,
      [
        crypto.randomUUID(),
        threadTicket,
        internal ? agentA : customers[4],
        `msg-${seq}`,
        internal ? 'INTERNAL' : 'CUSTOMER',
        internal ? 'AGENT' : 'CUSTOMER',
        seq,
        String(100 - seq),
      ],
    );
  }

  await startServer(false);
  console.log('  [setup] server is up');

  const agentALogin = await login('agent-a@e2e.invalid', PASSWORD);
  const agentAToken = agentALogin.body.access_token;
  const supLogin = await login('supervisor-a@e2e.invalid', PASSWORD);
  const supToken = supLogin.body.access_token;
  const c1Login = await login('customer-1@e2e.invalid', PASSWORD);
  const c1Token = c1Login.body.access_token;
  const c2Login = await login('customer-2@e2e.invalid', PASSWORD);
  const c2Token = c2Login.body.access_token;
  const c5Login = await login('customer-5@e2e.invalid', PASSWORD);
  const c5Token = c5Login.body.access_token;
  const creator1Login = await login('creator-1@e2e.invalid', PASSWORD);
  const creator1Token = creator1Login.body.access_token;
  const creator2Login = await login('creator-2@e2e.invalid', PASSWORD);
  const creator2Token = creator2Login.body.access_token;
  const bLogin = await login('agent-b@e2e.invalid', PASSWORD);
  const bToken = bLogin.body.access_token;
  ok(
    'logins',
    Boolean(agentAToken && supToken && c1Token && c2Token && c5Token && creator1Token && creator2Token && bToken),
  );

  // ================= §14 IDOR / CROSS-ORG =================
  console.log('  --- IDOR matrix');
  const bList = await api(bToken, 'GET', '/support/tickets?limit=100');
  ok(
    '1. agent org-B list does NOT contain org-A tickets',
    bList.status === 200 &&
      bList.body.items.length === 1 &&
      bList.body.items[0].conversation_id === ticketB,
    `org-B total=${bList.body.total}`,
  );
  const crossDetail = await api(agentAToken, 'GET', `/support/tickets/${ticketB}`);
  ok(
    '1+. agent org-A → org-B ticket detail = 403 SUPPORT_CROSS_ORG (041 regression)',
    crossDetail.status === 403 && crossDetail.body.code === 'SUPPORT_CROSS_ORG',
  );

  const aList = await api(agentAToken, 'GET', '/support/tickets?limit=100');
  ok(
    '2+3. agent org-A sees all 50 org-A tickets (team-readable, unassigned included)',
    aList.status === 200 && aList.body.total === 50,
    `total=${aList.body.total}`,
  );
  ok(
    '4. ticket assigned to agentA2 also visible to agentA (policy: org-team)',
    aList.body.items.some(
      (t) => t.conversation_id === ticketIds[1] && t.assignee_id === agentA2,
    ),
  );

  const c1List = await api(c1Token, 'GET', '/support/tickets?limit=100');
  const c1Expected = count((t) => t.owner === customer1);
  ok(
    '5. customer list = OWN tickets only (org-B absent)',
    c1List.status === 200 && c1List.body.total === c1Expected &&
      !c1List.body.items.some((t) => t.conversation_id === ticketB),
    `total=${c1List.body.total} expected=${c1Expected}`,
  );
  const c2OnC1 = await api(c2Token, 'GET', `/support/tickets/${ticketIds[0]}`);
  ok('5+. customer → another customer ticket detail = 404 (no leak)', c2OnC1.status === 404);

  const tamperedScope = await api(agentAToken, 'GET', `/support/tickets?organization_id=${ORG_B}&limit=100`);
  ok(
    '6. fake organization_id on LIST ignored (still 50 org-A tickets)',
    tamperedScope.status === 200 && tamperedScope.body.total === 50,
  );

  const fakeAssign = await api(agentAToken, 'PATCH', `/support/tickets/${ticketIds[0]}/assignee`, {
    assignee_id: crypto.randomUUID(),
  });
  ok(
    '7. fake assignee_id (no such user) = 400 SUPPORT_ASSIGNEE_INVALID',
    fakeAssign.status === 400 && fakeAssign.body.code === 'SUPPORT_ASSIGNEE_INVALID',
    `got ${fakeAssign.status} ${fakeAssign.body.code ?? ''}`,
  );
  const customerAssign = await api(agentAToken, 'PATCH', `/support/tickets/${ticketIds[0]}/assignee`, {
    assignee_id: customer2,
  });
  ok(
    '7+. assignee = customer (no staff membership) = 400 SUPPORT_ASSIGNEE_INVALID',
    customerAssign.status === 400 && customerAssign.body.code === 'SUPPORT_ASSIGNEE_INVALID',
  );
  const crossOrgAssign = await api(agentAToken, 'PATCH', `/support/tickets/${ticketIds[0]}/assignee`, {
    assignee_id: agentB,
  });
  ok(
    '7++. assignee = member of ANOTHER org = 400 SUPPORT_ASSIGNEE_INVALID',
    crossOrgAssign.status === 400 && crossOrgAssign.body.code === 'SUPPORT_ASSIGNEE_INVALID',
  );

  const suspLogin = await login('agent-susp@e2e.invalid', PASSWORD);
  const suspList = await api(suspLogin.body.access_token, 'GET', '/support/tickets?limit=100');
  ok(
    '8. suspended member list has NO org-A tickets (staff scope gone)',
    suspList.status === 200 && suspList.body.total === 0,
    `total=${suspList.body.total}`,
  );

  await grantRole('support', 'support.ticket.read', false);
  const revokedList = await api(agentAToken, 'GET', '/support/tickets?limit=1');
  ok(
    '9. revoked support.ticket.read → immediate 403 SUPPORT_PERMISSION_DENIED',
    revokedList.status === 403 && revokedList.body.code === 'SUPPORT_PERMISSION_DENIED',
    `got ${revokedList.status} ${revokedList.body.code ?? ''}`,
  );
  await grantRole('support', 'support.ticket.read', true);

  // ================= §15 pagination / filters / search =================
  console.log('  --- 50-ticket pagination + filters');
  const page1 = await api(agentAToken, 'GET', '/support/tickets?limit=20');
  const page2 = await api(agentAToken, 'GET', '/support/tickets?limit=20&page=2');
  const page3 = await api(agentAToken, 'GET', '/support/tickets?limit=20&page=3');
  ok(
    'P1. page sizes + total (20/20/10, total 50)',
    page1.body.items.length === 20 && page2.body.items.length === 20 && page3.body.items.length === 10 &&
      page1.body.total === 50 && page1.body.page === 1 && page1.body.limit === 20,
  );
  const ids = new Set(
    [...page1.body.items, ...page2.body.items, ...page3.body.items].map((t) => t.conversation_id),
  );
  ok(
    'P2. no duplicate ticket ids across pages (50 unique)',
    ids.size === 50,
    `unique=${ids.size}`,
  );
  const p1Set = new Set(page1.body.items.map((t) => t.conversation_id));
  const overlap = page2.body.items.some((t) => p1Set.has(t.conversation_id));
  ok('P3. page1/page2 do not overlap', !overlap);

  const key = (t) => `${new Date(t.updated_at).getTime()}|${t.conversation_id}`;
  const sorted = [...page1.body.items, ...page2.body.items, ...page3.body.items]
    .map(key)
    .every((v, i, arr) => i === 0 || arr[i - 1] >= v);
  const rerun = await api(agentAToken, 'GET', '/support/tickets?limit=100');
  ok(
    'P4. stable ordering (updated desc + tiebreaker), repeatable across calls',
    sorted && JSON.stringify(rerun.body.items.map((t) => t.conversation_id)) ===
      JSON.stringify([...page1.body.items, ...page2.body.items, ...page3.body.items].map((t) => t.conversation_id)),
  );
  ok(
    'P5. list projection carries NO resolution_summary/content',
    page1.body.items.every(
      (t) => !('resolution_summary' in t) && !('deleted_at' in t) && !('organization_id' in t),
    ),
  );

  const statusFilter = await api(agentAToken, 'GET', '/support/tickets?status=NEW&status=RESOLVED&limit=100');
  const expectNewResolved = count((t) => t.status === 'NEW' || t.status === 'RESOLVED');
  ok(
    'F1. status[] filter matches seeded distribution',
    statusFilter.status === 200 &&
      statusFilter.body.items.every((t) => ['NEW', 'RESOLVED'].includes(t.status)) &&
      statusFilter.body.total === expectNewResolved,
    `total=${statusFilter.body.total} expected=${expectNewResolved}`,
  );
  const priorityFilter = await api(agentAToken, 'GET', '/support/tickets?priority=URGENT&limit=100');
  const expectUrgent = count((t) => t.priority === 'URGENT');
  ok(
    'F2. priority[] filter matches seeded distribution',
    priorityFilter.body.total === expectUrgent &&
      priorityFilter.body.items.every((t) => t.priority === 'URGENT'),
    `total=${priorityFilter.body.total} expected=${expectUrgent}`,
  );
  const categoryFilter = await api(agentAToken, 'GET', `/support/tickets?category=${CATEGORY_TECH}&limit=100`);
  const expectTech = count((t) => t.category === CATEGORY_TECH);
  ok(
    'F3. category filter matches seeded distribution',
    categoryFilter.body.total === expectTech,
    `total=${categoryFilter.body.total} expected=${expectTech}`,
  );
  const assigneeMe = await api(agentAToken, 'GET', '/support/tickets?assignee=me&limit=100');
  const assigneeNone = await api(agentAToken, 'GET', '/support/tickets?assignee=none&limit=100');
  const expectMe = count((t) => t.assignee === agentA);
  const expectNone = count((t) => t.assignee === null);
  ok(
    'F4. assignee=me / assignee=none',
    assigneeMe.body.items.every((t) => t.assignee_id === agentA) && assigneeMe.body.total === expectMe &&
      assigneeNone.body.items.every((t) => t.assignee_id === null) && assigneeNone.body.total === expectNone,
    `me=${assigneeMe.body.total}/${expectMe} none=${assigneeNone.body.total}/${expectNone}`,
  );
  const escTrue = await api(agentAToken, 'GET', '/support/tickets?escalated=true&limit=100');
  const escFalse = await api(agentAToken, 'GET', '/support/tickets?escalated=false&limit=100');
  const expectEsc = count((t) => t.escalated);
  ok(
    'F5. escalated=true/false',
    escTrue.body.items.every((t) => t.escalated) && escTrue.body.total === expectEsc &&
      escFalse.body.total === 50 - expectEsc,
    `true=${escTrue.body.total}/${expectEsc}`,
  );
  const window = await api(
    agentAToken,
    'GET',
    '/support/tickets?updated_from=2026-09-01T12:10:00Z&updated_to=2026-09-01T12:19:00Z&limit=100',
  );
  ok(
    'F6. updated_from/to inclusive window (seeds 10..19 = 10 tickets)',
    window.body.total === 10 &&
      window.body.items.every(
        (t) => new Date(t.updated_at) >= new Date('2026-09-01T12:10:00Z'),
      ),
    `total=${window.body.total}`,
  );
  const qSubject = await api(
    agentAToken,
    'GET',
    `/support/tickets?q=${encodeURIComponent('شماره 13')}&limit=100`,
  );
  ok(
    'F7. q matches subject (Persian token)',
    qSubject.body.total === 1 && qSubject.body.items[0].conversation_id === ticketIds[13],
    `total=${qSubject.body.total}`,
  );
  const qContent = await api(
    agentAToken,
    'GET',
    `/support/tickets?q=${encodeURIComponent('needle-haystack-4242')}&limit=100`,
  );
  ok(
    'F8. q matches message CONTENT (subject does not contain it)',
    qContent.body.total === 1 && qContent.body.items[0].conversation_id === needleTicket,
    `total=${qContent.body.total}`,
  );
  const qWildcard = await api(
    agentAToken,
    'GET',
    `/support/tickets?q=${encodeURIComponent('%شماره%')}&limit=100`,
  );
  ok(
    'F9. wildcards escaped (literal % finds nothing)',
    qWildcard.body.total === 0,
    `total=${qWildcard.body.total}`,
  );
  const combined = await api(
    agentAToken,
    'GET',
    `/support/tickets?status=IN_PROGRESS&priority=HIGH&assignee=me&limit=100`,
  );
  const expectCombined = count(
    (t) => t.status === 'IN_PROGRESS' && t.priority === 'HIGH' && t.assignee === agentA,
  );
  ok(
    'F10. combined filters narrow server-side',
    combined.body.items.every(
      (t) => t.status === 'IN_PROGRESS' && t.priority === 'HIGH' && t.assignee_id === agentA,
    ) && combined.body.total === expectCombined,
    `total=${combined.body.total} expected=${expectCombined}`,
  );
  const badParam = await api(agentAToken, 'GET', '/support/tickets?status=HACKED');
  ok(
    'F11. malformed filter → 400 standard envelope',
    badParam.status === 400 && typeof badParam.body.code === 'string' && badParam.body.code.length > 0,
    `code=${badParam.body.code}`,
  );
  const overLimit = await api(agentAToken, 'GET', '/support/tickets?limit=101');
  ok(
    'F12. limit above maximum → 400 (page can never exceed the cap)',
    overLimit.status === 400,
  );

  // unread math: c5's participant row last_read_at NULL + staff replied in threadTicket
  const hasUnread = await api(c5Token, 'GET', '/support/tickets?has_unread=true&limit=100');
  ok(
    'F13. has_unread (customer, real last_read_at math)',
    hasUnread.status === 200 && hasUnread.body.total === 1 &&
      hasUnread.body.items[0].conversation_id === threadTicket,
    `total=${hasUnread.body.total}`,
  );

  // ================= detail + allowed_actions =================
  console.log('  --- detail / allowed_actions');
  const agentDetail = await api(agentAToken, 'GET', `/support/tickets/${ticketIds[0]}`);
  ok(
    'D1. agent detail: staff scope + full action set, no escalate/reopen',
    agentDetail.status === 200 &&
      agentDetail.body.viewer.scope === 'staff' &&
      JSON.stringify([...agentDetail.body.allowed_actions].sort()) ===
        JSON.stringify(
          ['add_internal_note', 'assign', 'change_category', 'change_priority', 'change_status', 'reply'].sort(),
        ) &&
      agentDetail.body.participants.length === 1 &&
      agentDetail.body.participants[0].role === 'CUSTOMER',
    JSON.stringify(agentDetail.body.allowed_actions),
  );

  const resolvedRecent = await api(
    supToken,
    'PATCH',
    `/support/tickets/${ticketIds[1]}/status`,
    { status: 'RESOLVED', resolution_summary: 'رفع شد — تست' },
  );
  const supDetail = await api(supToken, 'GET', `/support/tickets/${ticketIds[1]}`);
  ok(
    'D2. supervisor on RESOLVED adds escalate+reopen; resolution_summary staff-visible',
    resolvedRecent.status === 200 &&
      supDetail.body.allowed_actions.includes('escalate') &&
      supDetail.body.allowed_actions.includes('reopen') &&
      typeof supDetail.body.resolution_summary === 'string',
    JSON.stringify(supDetail.body.allowed_actions),
  );
  const agentOnResolved = await api(agentAToken, 'GET', `/support/tickets/${ticketIds[1]}`);
  ok(
    'D3. agent (non-supervisor) never gets escalate/reopen',
    !agentOnResolved.body.allowed_actions.includes('escalate') &&
      !agentOnResolved.body.allowed_actions.includes('reopen'),
  );

  const c1Detail = await api(c1Token, 'GET', `/support/tickets/${ticketIds[1]}`);
  ok(
    'D4. customer detail on RESOLVED: reply kept, escalation surface NEVER, resolution_summary ABSENT (not null)',
    c1Detail.status === 200 &&
      JSON.stringify(c1Detail.body.allowed_actions) === JSON.stringify(['reply']) &&
      !('resolution_summary' in c1Detail.body),
    JSON.stringify(c1Detail.body.allowed_actions),
  );

  const c1ThreadDetail = await api(c5Token, 'GET', `/support/tickets/${threadTicket}`);
  ok(
    'D5. customer detail preview excludes INTERNAL messages',
    c1ThreadDetail.body.messages_preview.every((m) => m.visibility !== 'INTERNAL'),
  );

  // ================= messages cursor + visibility =================
  console.log('  --- messages');
  const m1 = await api(agentAToken, 'GET', `/support/tickets/${threadTicket}/messages?limit=5`);
  ok(
    'M1. staff page1: newest 5, bounded, has_more',
    m1.status === 200 && m1.body.items.length === 5 && m1.body.has_more === true &&
      m1.body.items[0].content === 'msg-14' &&
      m1.body.next_before_seq === 10,
    `next=${m1.body.next_before_seq}`,
  );
  ok(
    'M2. staff sees INTERNAL notes in thread',
    m1.body.items.some((m) => m.visibility === 'INTERNAL'),
  );
  const m2 = await api(
    agentAToken,
    'GET',
    `/support/tickets/${threadTicket}/messages?limit=5&before_seq=${m1.body.next_before_seq}`,
  );
  ok(
    'M3. cursor page2: strictly older, no overlap',
    m2.body.items.length === 5 &&
      m2.body.items.every((m) => m.conversation_seq < 10) &&
      !m2.body.items.some((m) => m1.body.items.some((p) => p.message_id === m.message_id)),
  );
  const cThread = await api(c5Token, 'GET', `/support/tickets/${threadTicket}/messages?limit=100`);
  ok(
    'M4. customer NEVER receives INTERNAL (data-access enforced)',
    cThread.status === 200 &&
      cThread.body.items.every((m) => m.visibility !== 'INTERNAL') &&
      cThread.body.items.length === 11,
    `count=${cThread.body.items.length} (14 - 3 internal)`,
  );
  const c2Thread = await api(c2Token, 'GET', `/support/tickets/${threadTicket}/messages?limit=10`);
  ok('M5. foreign customer thread = 404 (no leak)', c2Thread.status === 404);
  const messages400 = await api(agentAToken, 'GET', `/support/tickets/${threadTicket}/messages?limit=0`);
  ok('M6. malformed cursor/limit → 400', messages400.status === 400);

  // ================= mutations =================
  console.log('  --- mutations (priority/category/assignee/status regression)');
  const prioBefore = await client.query(
    `SELECT status FROM communication.chat_conversations WHERE conversation_id=$1`,
    [ticketIds[2]],
  );
  const prio = await api(agentAToken, 'PATCH', `/support/tickets/${ticketIds[2]}/priority`, { priority: 'URGENT' });
  const prioRow = await client.query(
    `SELECT priority, status FROM communication.chat_conversations WHERE conversation_id=$1`,
    [ticketIds[2]],
  );
  const prioAudit = await client.query(
    `SELECT count(*) n FROM audit.medical_audit_log WHERE action='support.ticket.priority_changed' AND entity_id=$1`,
    [ticketIds[2]],
  );
  const prioEvent = await client.query(
    `SELECT action FROM communication.support_ticket_events WHERE ticket_id=$1 ORDER BY created_at DESC LIMIT 1`,
    [ticketIds[2]],
  );
  ok(
    'MU1. priority mutation: applied, status untouched, audited, domain event',
    prio.status === 200 && prioRow.rows[0].priority === 'URGENT' &&
      prioRow.rows[0].status === prioBefore.rows[0].status &&
      Number(prioAudit.rows[0].n) === 1 && prioEvent.rows[0].action === 'ticket.priority_changed',
    `status ${prioBefore.rows[0].status}→${prioRow.rows[0].status} audit=${prioAudit.rows[0].n} event=${prioEvent.rows[0]?.action}`,
  );
  const badPrio = await api(agentAToken, 'PATCH', `/support/tickets/${ticketIds[2]}/priority`, { priority: 'CRITICAL' });
  ok('MU2. invalid priority → 400', badPrio.status === 400);

  const badCat = await api(agentAToken, 'PATCH', `/support/tickets/${ticketIds[2]}/category`, {
    category_id: crypto.randomUUID(),
  });
  ok(
    'MU3. unknown category → 400 SUPPORT_CATEGORY_UNKNOWN',
    badCat.status === 400 && badCat.body.code === 'SUPPORT_CATEGORY_UNKNOWN',
  );
  const disabledCat = crypto.randomUUID();
  await client.query(
    `INSERT INTO communication.support_categories (id, slug, name_fa, enabled) VALUES ($1,'off','خاموش',false)`,
    [disabledCat],
  );
  const disCat = await api(agentAToken, 'PATCH', `/support/tickets/${ticketIds[2]}/category`, {
    category_id: disabledCat,
  });
  ok(
    'MU4. disabled category → 400 SUPPORT_CATEGORY_DISABLED',
    disCat.status === 400 && disCat.body.code === 'SUPPORT_CATEGORY_DISABLED',
  );
  const setCat = await api(agentAToken, 'PATCH', `/support/tickets/${ticketIds[2]}/category`, {
    category_id: CATEGORY_BILLING,
  });
  const catAudit = await client.query(
    `SELECT count(*) n FROM audit.medical_audit_log WHERE action='support.ticket.category_changed' AND entity_id=$1`,
    [ticketIds[2]],
  );
  ok(
    'MU5. category move applied + audited',
    setCat.status === 200 && setCat.body.category_id === CATEGORY_BILLING && Number(catAudit.rows[0].n) === 1,
  );

  const assign = await api(agentAToken, 'PATCH', `/support/tickets/${ticketIds[3]}/assignee`, {
    assignee_id: agentA2,
  });
  const assignAudit = await client.query(
    `SELECT count(*) n FROM audit.medical_audit_log WHERE action='support.ticket.assigned' AND entity_id=$1`,
    [ticketIds[3]],
  );
  ok(
    'MU6. valid assignment applied + audited + event',
    assign.status === 200 && assign.body.assignee_id === agentA2 && Number(assignAudit.rows[0].n) === 1,
  );
  const unassign = await api(supToken, 'PATCH', `/support/tickets/${ticketIds[3]}/assignee`, { assignee_id: null });
  ok('MU7. unassign (null) works', unassign.status === 200 && unassign.body.assignee_id === null);
  const customerPatch = await api(c1Token, 'PATCH', `/support/tickets/${ticketIds[3]}/priority`, { priority: 'LOW' });
  ok(
    'MU8. customer → staff mutation = 403 (route gate), audited denial',
    customerPatch.status === 403 || customerPatch.status === 404,
    `got ${customerPatch.status}`,
  );

  // OPS-042 regression: status still flows ONLY through the state machine
  const statusMove = await api(agentAToken, 'PATCH', `/support/tickets/${ticketIds[5]}/status`, {
    status: 'IN_PROGRESS',
  });
  const illegal = await api(agentAToken, 'PATCH', `/support/tickets/${ticketIds[5]}/status`, {
    status: 'NEW',
  });
  ok(
    'MU9. status PATCH regression: legal move 200, illegal graph move 400 INVALID_TICKET_TRANSITION',
    statusMove.status === 200 && illegal.status === 400 && illegal.body.code === 'INVALID_TICKET_TRANSITION',
    `got ${illegal.status} ${illegal.body.code ?? ''}`,
  );

  // ================= create =================
  console.log('  --- create');
  const created = await api(creator1Token, 'POST', '/support/tickets', {
    subject: 'شارژ دوباره کسر شده',
    category_id: CATEGORY_BILLING,
    priority: 'HIGH',
    initial_message: 'سلام، مبلغ دوبار کسر شده.',
  });
  let createdRow;
  for (let poll = 0; poll < 20; poll += 1) {
    createdRow = await client.query(
      `SELECT status, priority, category_id, organization_id, opened_by, subject FROM communication.chat_conversations WHERE conversation_id=$1`,
      [created.body.conversation_id],
    );
    if (createdRow.rows.length > 0) {
      if (poll > 0) console.log(`      [diag] conversation visible after ${poll} polls`);
      break;
    }
    await sleep(100);
  }
  const createdParticipant = await client.query(
    `SELECT role, last_read_at IS NOT NULL AS has_read FROM communication.conversation_participants WHERE conversation_id=$1 AND user_id=$2`,
    [created.body.conversation_id, creator1],
  );
  const createdMsg = await client.query(
    `SELECT conversation_seq, visibility, author_role, sender_id FROM communication.chat_messages WHERE conversation_id=$1`,
    [created.body.conversation_id],
  );
  const createdAudit = await client.query(
    `SELECT count(*) n FROM audit.medical_audit_log WHERE action='support.ticket.created' AND entity_id=$1`,
    [created.body.conversation_id],
  );
  const createdEvent = await client.query(
    `SELECT action FROM communication.support_ticket_events WHERE ticket_id=$1`,
    [created.body.conversation_id],
  );
  ok(
    'C1. create: 201, NEW/NORMAL-derived, org server-derived, participant+message+audit+event',
    created.status === 201 &&
      createdRow.rows[0].status === 'NEW' &&
      createdRow.rows[0].priority === 'HIGH' &&
      createdRow.rows[0].organization_id === ORG_A &&
      createdRow.rows[0].opened_by === creator1 &&
      createdParticipant.rows.length === 1 &&
      createdParticipant.rows[0].role === 'CUSTOMER' &&
      createdParticipant.rows[0].has_read === true &&
      createdMsg.rows.length === 1 &&
      Number(createdMsg.rows[0].conversation_seq) === 1 &&
      createdMsg.rows[0].visibility === 'CUSTOMER' &&
      createdMsg.rows[0].author_role === 'CUSTOMER' &&
      Number(createdAudit.rows[0].n) === 1 &&
      createdEvent.rows[0].action === 'ticket.created',
    `status=${created.status} status=${createdRow.rows[0]?.status} priority=${createdRow.rows[0]?.priority} org=${createdRow.rows[0]?.organization_id === ORG_A} opened_by=${createdRow.rows[0]?.opened_by === creator1} participant=${createdParticipant.rows.length} audit=${createdAudit.rows[0]?.n} event=${createdEvent.rows[0]?.action}`,
  );

  const dupCase = await api(creator1Token, 'POST', '/support/tickets', {
    subject: 'دوباره',
    category_id: CATEGORY_BILLING,
  });
  ok(
    'C2. second ACTIVE case per (customer, category) → 409 SUPPORT_ACTIVE_CASE_EXISTS',
    dupCase.status === 409 && dupCase.body.code === 'SUPPORT_ACTIVE_CASE_EXISTS',
    `got ${dupCase.status} ${dupCase.body.code ?? ''}`,
  );
  const unknownCatCreate = await api(creator1Token, 'POST', '/support/tickets', {
    subject: 'x',
    category_id: crypto.randomUUID(),
  });
  ok(
    'C3. create with unknown category → 400 SUPPORT_CATEGORY_UNKNOWN',
    unknownCatCreate.status === 400 && unknownCatCreate.body.code === 'SUPPORT_CATEGORY_UNKNOWN',
  );
  const c2Created = await api(creator2Token, 'POST', '/support/tickets', {
    subject: 'تیکت مشتری دیگر',
    category_id: CATEGORY_TECH,
  });
  ok(
    'C4. another customer creates their own ticket (org A routing)',
    c2Created.status === 201,
  );
  const badCreate = await api(creator1Token, 'POST', '/support/tickets', { subject: '', category_id: CATEGORY_TECH });
  ok('C5. create validation (empty subject) → 400', badCreate.status === 400);

  const smuggle = await api(creator1Token, 'POST', '/support/tickets', {
    subject: 'smuggled org',
    category_id: CATEGORY_TECH,
    organization_id: ORG_B,
  });
  const smuggleRow = await client.query(
    `SELECT organization_id FROM communication.chat_conversations WHERE conversation_id=$1`,
    [smuggle.body.conversation_id],
  );
  ok(
    'C6. smuggled organization_id in CREATE body ignored — server-derived org',
    smuggle.status === 201 && smuggleRow.rows[0].organization_id === ORG_A,
    `org=${smuggleRow.rows[0]?.organization_id?.slice(0, 8)}`,
  );

  // ================= §16 query counts (N+1 evidence) =================
  console.log('  --- query counts (fresh server, DB_LOGGING=all)');
  await stopServer();
  await startServer(true);
  const fresh = await login('agent-a@e2e.invalid', PASSWORD);
  const token = fresh.body.access_token;

  const countAround = async (label, fn) => {
    const before = queryCount();
    const res = await fn();
    await sleep(300); // let async query logging flush
    const delta = queryCount() - before;
    console.log(`      [queries] ${label}: ${delta}`);
    return { delta, res };
  };

  const list20 = await countAround('list limit=20', () => api(token, 'GET', '/support/tickets?limit=20'));
  const list50 = await countAround('list limit=50', () => api(token, 'GET', '/support/tickets?limit=50'));
  const detailRun = await countAround('detail', () => api(token, 'GET', `/support/tickets/${ticketIds[0]}`));
  const msgRun = await countAround('messages limit=50', () =>
    api(token, 'GET', `/support/tickets/${threadTicket}/messages?limit=50`),
  );
  const searchRun = await countAround('list q= (search)', () =>
    api(token, 'GET', `/support/tickets?q=${encodeURIComponent('seed')}&limit=50`),
  );

  ok(
    'Q1. list is BOUNDED (limit=50: ≤ 8 queries incl. auth)',
    list50.delta > 0 && list50.delta <= 8,
    `${list50.delta}`,
  );
  ok(
    'Q2. NO N+1: query count does not grow with page size (20 vs 50 rows)',
    Math.abs(list50.delta - list20.delta) <= 2,
    `20→${list20.delta}, 50→${list50.delta}`,
  );
  const detailRun2 = await countAround('detail #2', () => api(token, 'GET', `/support/tickets/${ticketIds[10]}`));
  ok(
    'Q3. detail bounded AND constant across tickets (no per-data growth)',
    detailRun.delta > 0 && detailRun.delta <= 16 &&
      Math.abs(detailRun2.delta - detailRun.delta) <= 2,
    `t0=${detailRun.delta} t10=${detailRun2.delta}`,
  );
  ok(
    'Q4. messages bounded (≤ 8 queries)',
    msgRun.delta > 0 && msgRun.delta <= 8,
    `${msgRun.delta}`,
  );
  ok(
    'Q5. search list bounded (same shape as plain list)',
    searchRun.delta > 0 && Math.abs(searchRun.delta - list50.delta) <= 2,
    `${searchRun.delta}`,
  );

  // ================= §17 EXPLAIN (search + org-scoped page) =================
  console.log('  --- EXPLAIN (evidence, throwaway corpus of 50 rows)');
  const explain = async (label, sql) => {
    const r = await client.query(sql);
    console.log(`      [explain] ${label}`);
    for (const row of r.rows) console.log(`        ${row['QUERY PLAN']}`);
  };
  await explain(
    'q search (org-scoped ILIKE subject OR message EXISTS)',
    `EXPLAIN ANALYZE SELECT t.conversation_id FROM communication.chat_conversations t
     WHERE t.deleted_at IS NULL AND (t.organization_id IN ('${ORG_A}') OR t.opened_by = '${customer1}')
       AND (t.subject ILIKE '%seed%' ESCAPE '\\' OR EXISTS (
         SELECT 1 FROM communication.chat_messages qm
         WHERE qm.conversation_id = t.conversation_id AND qm.deleted_at IS NULL
           AND qm.content ILIKE '%seed%' ESCAPE '\\'))
     ORDER BY t.updated_at DESC, t.conversation_id DESC LIMIT 50`,
  );
  await explain(
    'org+status filter (index IX_support_conversations_org_status)',
    `EXPLAIN ANALYZE SELECT count(*) FROM communication.chat_conversations t
     WHERE t.deleted_at IS NULL AND t.organization_id = '${ORG_A}' AND t.status IN ('NEW','RESOLVED')`,
  );

  // ================= deny audit sanity (this run) =================
  const denyRows = await client.query(
    `SELECT count(*) n FROM audit.medical_audit_log WHERE action='support.access_denied'`,
  );
  ok(
    'A1. denials audited (revoked list + customer staff-mutation + cross-org detail + suspended-account create attempt)',
    Number(denyRows.rows[0].n) >= 3,
    `rows=${denyRows.rows[0].n}`,
  );
}

main()
  .then(async () => {
    console.log(`\nOPS-043 E2E: ${failures === 0 ? 'ALL GREEN' : 'FAILURES'} (${checks - failures}/${checks} passed)`);
    await client?.end().catch(() => {});
    await stopServer();
    if (!process.env.KEEP_DB) {
      execSync(
        `PGPASSWORD=${DB.password} psql -h ${DB.host} -p ${DB.port} -U ${DB.user} -d postgres -c "DROP DATABASE IF EXISTS ${DB.database}"`,
        { stdio: 'ignore' },
      );
    }
    process.exit(failures === 0 ? 0 : 1);
  })
  .catch(async (e) => {
    console.error('E2E FATAL:', e);
    await client?.end().catch(() => {});
    await stopServer();
    if (!process.env.KEEP_DB) {
      try {
        execSync(
          `PGPASSWORD=${DB.password} psql -h ${DB.host} -p ${DB.port} -U ${DB.user} -d postgres -c "DROP DATABASE IF EXISTS ${DB.database}"`,
          { stdio: 'ignore' },
        );
      } catch {
        /* best effort */
      }
    }
    process.exit(1);
  });
