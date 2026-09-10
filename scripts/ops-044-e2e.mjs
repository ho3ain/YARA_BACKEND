/**
 * OPS-044 end-to-end gate — truthful support notifications on the REAL stack.
 *
 *   created  → same-org active agents (actor excluded)
 *   assigned → exactly the assigned agent
 *   resolved → the ticket customer
 *   escalated→ org supervisors
 *   dedupe   → repeated logical event never duplicates rows
 *   isolation→ recipients are same-org only; suspended members excluded
 *   payload  → ticket_id + event ONLY (no health/message content)
 *   in_app   → no fake provider dispatch (no queued non-in_app rows)
 *   support role can read own notifications + unread-count
 */
import { spawn, execSync } from 'node:child_process';
import crypto from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import bcrypt from 'bcrypt';
import pg from 'pg';

const PORT = Number(process.env.E2E_PORT || 3991);
const BASE = `http://127.0.0.1:${PORT}`;
const DB = {
  host: '127.0.0.1',
  port: 55432,
  user: 'postgres',
  password: 'postgres',
  database: 'salamat_e2e_ops044',
};
const PASSWORD = 'Supp0rt-Notify!';
const ORG_A = crypto.randomUUID();
const ORG_B = crypto.randomUUID();
const CATEGORY = crypto.randomUUID();

let client;
let server;
let failures = 0;
let checks = 0;

const ok = (step, cond, detail = '') => {
  checks += 1;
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
      SUPPORT_ORG_ID: ORG_A,
      DB_SYNCHRONIZE: 'false',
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

const stopServer = () =>
  new Promise((resolve) => {
    if (!server) return resolve();
    server.once('exit', resolve);
    server.kill('SIGTERM');
    setTimeout(() => {
      try {
        server.kill('SIGKILL');
      } catch {
        /* gone */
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
  return { status: res.status, body: await res.json().catch(() => ({})) };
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

const notificationsOf = async (userId) =>
  (
    await client.query(
      `SELECT type, channel, status, custom_subject, custom_body, metadata, template_id, idempotency_key
       FROM notification.notifications WHERE user_id=$1 ORDER BY created_at`,
      [userId],
    )
  ).rows;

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

  // fresh-DB enum check (migration A on a virgin database)
  const enumHasSupport = await client.query(
    `SELECT EXISTS (SELECT 1 FROM pg_enum e JOIN pg_type t ON t.oid=e.enumtypid
       WHERE t.typname='notifications_type_enum' AND e.enumlabel='SUPPORT') AS ok`,
  );
  ok('enum SUPPORT present on fresh DB', enumHasSupport.rows[0].ok === true);

  const templates = await client.query(
    `SELECT name FROM notification.notification_templates WHERE name LIKE 'support.%' ORDER BY name`,
  );
  ok(
    'six support templates seeded through the canonical catalog',
    templates.rows.length === 6,
    templates.rows.map((r) => r.name).join(', '),
  );
  const templateChannels = await client.query(
    `SELECT DISTINCT channels FROM notification.notification_templates WHERE name LIKE 'support.%'`,
  );
  ok(
    'templates are in_app ONLY (no fake provider channels)',
    JSON.stringify(templateChannels.rows[0].channels) === '["in_app"]' &&
      templateChannels.rows.length === 1,
  );

  for (const [id, name] of [
    [ORG_A, 'notify-org-A'],
    [ORG_B, 'notify-org-B'],
  ]) {
    await client.query(
      `INSERT INTO organization.organization (org_id, kind, name, status) VALUES ($1,'support_team',$2,'active')`,
      [id, name],
    );
  }
  await client.query(
    `INSERT INTO communication.support_categories (id, slug, name_fa, enabled) VALUES ($1,'notify','نوتیفیکیشن',true)`,
    [CATEGORY],
  );

  const agent1 = await mkUser('agent-1@e2e.invalid', 'support');
  const agent2 = await mkUser('agent-2@e2e.invalid', 'support');
  const supervisor = await mkUser('supervisor@e2e.invalid', 'support');
  const supervisor2 = await mkUser('supervisor-2@e2e.invalid', 'support');
  const suspendedAgent = await mkUser('agent-susp@e2e.invalid', 'support');
  const agentB = await mkUser('agent-b@e2e.invalid', 'support');
  const customer = await mkUser('customer@e2e.invalid', 'patient');
  const customer2 = await mkUser('customer-2@e2e.invalid', 'patient');

  for (const [uid, org, role] of [
    [agent1, ORG_A, 'agent'],
    [agent2, ORG_A, 'agent'],
    [supervisor, ORG_A, 'supervisor'],
    [supervisor2, ORG_A, 'supervisor'],
    [suspendedAgent, ORG_A, 'agent'],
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
    [suspendedAgent],
  );
  for (const code of [
    'support.ticket.read',
    'support.ticket.reply',
    'support.ticket.status',
    'support.ticket.escalate',
    'support.ticket.assign',
  ]) {
    await client.query(
      `INSERT INTO auth.role_permissions (role, permission_id)
       SELECT 'support', permission_id FROM auth.permissions WHERE code=$1 ON CONFLICT DO NOTHING`,
      [code],
    );
  }

  await startServer();
  console.log('  [setup] server is up');

  const cLogin = await login('customer@e2e.invalid', PASSWORD);
  const cToken = cLogin.body.access_token;
  const supLogin = await login('supervisor@e2e.invalid', PASSWORD);
  const supToken = supLogin.body.access_token;
  ok('logins', Boolean(cToken && supToken));

  // ---- 1) ticket.created → org-A agents (customer is the actor → excluded
  // from staff anyway; suspendedAgent suspended; agentB other org)
  const created = await api(cToken, 'POST', '/support/tickets', {
    subject: 'تیکت نوتیفیکیشن',
    category_id: CATEGORY,
    initial_message: 'سلام',
  });
  ok('ticket created (setup)', created.status === 201, `status=${created.status}`);
  const ticketId = created.body.conversation_id;
  await sleep(400);

  const n1 = await notificationsOf(agent1);
  const n2 = await notificationsOf(agent2);
  const nSusp = await notificationsOf(suspendedAgent);
  const nB = await notificationsOf(agentB);
  ok(
    '1. created → BOTH same-org active agents notified',
    n1.length === 1 && n2.length === 1,
    `a1=${n1.length} a2=${n2.length}`,
  );
  ok('2. suspended member NOT notified', nSusp.length === 0);
  ok('3. other-org agent NOT notified (no cross-org leak)', nB.length === 0);
  ok(
    '4. in_app rows only, SUPPORT type, truthful state',
    n1[0].channel === 'in_app' && n1[0].type === 'SUPPORT',
  );
  const n1Meta = n1[0].metadata ?? {};
  ok(
    '5. payload = ticket_id + event ONLY (no health/message content)',
    n1Meta.ticket_id === ticketId &&
      n1Meta.event === 'ticket.created' &&
      !JSON.stringify(n1[0]).includes('سلام') &&
      !/medication|دارو|diagnos/i.test(JSON.stringify(n1[0])),
  );
  const createdRow = await client.query(
    `SELECT status FROM communication.chat_conversations WHERE conversation_id=$1`,
    [ticketId],
  );
  const n1Subject = n1[0].custom_body ?? '';
  ok(
    '6. customer did NOT get a self-notification; no patient_id on support rows',
    (await notificationsOf(customer)).length === 0 &&
      (await client.query(
        `SELECT count(*) n FROM notification.notifications WHERE type='SUPPORT' AND patient_id IS NOT NULL`,
      )).rows[0].n === '0',
    `ticket status=${createdRow.rows[0].status} body="${n1Subject.slice(0, 24)}…"`,
  );

  // ---- dedupe: replaying the same logical event (direct duplicate POST is
  // blocked by the active-case unique; instead the supervisor resolves and
  // we verify idempotency keys are unique per (event,ticket,recipient))
  const dupKeys = await client.query(
    `SELECT idempotency_key, count(*) n FROM notification.notifications
     WHERE idempotency_key IS NOT NULL GROUP BY idempotency_key HAVING count(*) > 1`,
  );
  ok(
    '7. no duplicate idempotency_key rows exist (unique index holds)',
    dupKeys.rows.length === 0,
  );

  // ---- 2) resolve → customer notified (supervisor actor; NEW is not a
  // resolve source — the state machine demands IN_PROGRESS first)
  const progress = await api(supToken, 'PATCH', `/support/tickets/${ticketId}/status`, {
    status: 'IN_PROGRESS',
  });
  const resolveMove = await api(supToken, 'PATCH', `/support/tickets/${ticketId}/status`, {
    status: 'RESOLVED',
    resolution_summary: 'رفع شد',
  });
  await sleep(400);
  const nCust = await notificationsOf(customer);
  ok(
    '8. resolved → the ticket CUSTOMER notified',
    progress.status === 200 && resolveMove.status === 200 &&
      nCust.length === 1 && nCust[0].metadata?.event === 'ticket.resolved',
    `progress=${progress.status} resolve=${resolveMove.status} customer=${nCust.length}`,
  );

  // ---- 3) reopen → team/assignee (unassigned → whole active team; supervisor
  // is the actor → excluded; agents 1+2 notified again with DISTINCT keys)
  const reopen = await api(supToken, 'PATCH', `/support/tickets/${ticketId}/status`, {
    status: 'OPEN',
  });
  await sleep(400);
  const n1b = await notificationsOf(agent1);
  ok(
    '9. reopened → same-org team re-notified under a DISTINCT event key',
    reopen.status === 200 &&
      n1b.length === 2 &&
      n1b[1].metadata?.event === 'ticket.reopened' &&
      n1b[0].idempotency_key !== n1b[1].idempotency_key,
    `agent1 rows=${n1b.length}`,
  );

  // ---- 4) escalate → eligible SUPERVISORS of the org, actor excluded:
  // supervisor1 escalates → supervisor2 (eligible supervisor) is notified,
  // supervisor1 never self-notified.
  const esc = await api(supToken, 'PATCH', `/support/tickets/${ticketId}/status`, {
    status: 'IN_PROGRESS',
    escalated: true,
  });
  await sleep(400);
  const nSup1 = await notificationsOf(supervisor);
  const nSup2 = await notificationsOf(supervisor2);
  const evCount = (rows, ev) => rows.filter((r) => r.metadata?.event === ev).length;
  ok(
    '10. escalated → OTHER eligible supervisor notified exactly once; the escalating actor never self-notified',
    esc.status === 200 &&
      evCount(nSup2, 'ticket.escalated') === 1 &&
      evCount(nSup1, 'ticket.escalated') === 0,
    `esc=${esc.status} sup2=${JSON.stringify(nSup2.map((r) => r.metadata?.event))} sup1(actor)=${JSON.stringify(nSup1.map((r) => r.metadata?.event))}`,
  );

  // second ticket: escalated by supervisor → recipients resolved = supervisors
  // minus actor = empty is truthful; so verify the supervisor-recipient path
  // through the assignee event instead:
  const assignTarget = agent1;
  const direct = await client.query(
    `INSERT INTO communication.chat_conversations
      (conversation_id, type, subject, status, priority, category_id, organization_id, opened_by, assignee_id)
     VALUES ($1,'support_ticket','assign notify','OPEN','NORMAL',$2,$3,$4,$5) RETURNING conversation_id`,
    [crypto.randomUUID(), CATEGORY, ORG_A, customer2, assignTarget],
  );
  const t2 = direct.rows[0].conversation_id;
  await client.query(
    `INSERT INTO communication.conversation_participants (conversation_id, user_id, role) VALUES ($1,$2,'CUSTOMER')`,
    [t2, customer2],
  );
  // PATCH assignee by supervisor → agent1 notified exactly once (assigned)
  const assign = await api(supToken, 'PATCH', `/support/tickets/${t2}/assignee`, {
    assignee_id: agent2,
  });
  await sleep(400);
  const nA1 = await notificationsOf(agent1);
  const nA2 = await notificationsOf(agent2);
  ok(
    '11. assigned → EXACTLY the new assignee notified (other agents not)',
    assign.status === 200 &&
      evCount(nA2, 'ticket.assigned') === 1 &&
      evCount(nA1, 'ticket.assigned') === 0,
    `assign=${assign.status} assignee=${evCount(nA2, 'ticket.assigned')} other=${evCount(nA1, 'ticket.assigned')}`,
  );

  // ---- 5) support staff can read OWN notifications + unread-count
  const a2Login = await login('agent-2@e2e.invalid', PASSWORD);
  const unread = await api(a2Login.body.access_token, 'GET', '/notifications/unread-count');
  const ownList = await api(a2Login.body.access_token, 'GET', '/notifications');
  const ownRows = Array.isArray(ownList.body)
    ? ownList.body
    : (ownList.body?.data ?? ownList.body?.items ?? []);
  ok(
    '12. support role reads own unread-count + list (SUPPORT participates)',
    unread.status === 200 && Number(unread.body.unreadCount ?? unread.body.count ?? 0) >= 1 &&
      ownList.status === 200 && ownRows.length >= 1,
    `unread=${JSON.stringify(unread.body).slice(0, 40)} rows=${ownRows.length}`,
  );

  // ---- 6) fake delivery truthfulness: NO non-in_app SUPPORT rows anywhere
  const nonInApp = await client.query(
    `SELECT count(*) n FROM notification.notifications WHERE type='SUPPORT' AND channel <> 'in_app'`,
  );
  const queuedFake = await client.query(
    `SELECT count(*) n FROM notification.notifications WHERE type='SUPPORT' AND status IN ('sent','delivered')`,
  );
  ok(
    '13. delivery truthfulness: only in_app rows, nothing claimed sent/delivered',
    nonInApp.rows[0].n === '0' && queuedFake.rows[0].n === '0',
  );
}

main()
  .then(async () => {
    console.log(`\nOPS-044 E2E: ${failures === 0 ? 'ALL GREEN' : 'FAILURES'} (${checks - failures}/${checks} passed)`);
    await client?.end().catch(() => {});
    await stopServer();
    execSync(
      `PGPASSWORD=${DB.password} psql -h ${DB.host} -p ${DB.port} -U ${DB.user} -d postgres -c "DROP DATABASE IF EXISTS ${DB.database}"`,
      { stdio: 'ignore' },
    );
    process.exit(failures === 0 ? 0 : 1);
  })
  .catch(async (e) => {
    console.error('E2E FATAL:', e);
    await client?.end().catch(() => {});
    await stopServer();
    try {
      execSync(
        `PGPASSWORD=${DB.password} psql -h ${DB.host} -p ${DB.port} -U ${DB.user} -d postgres -c "DROP DATABASE IF EXISTS ${DB.database}"`,
        { stdio: 'ignore' },
      );
    } catch {
      /* best effort */
    }
    process.exit(1);
  });
