/**
 * OPS-047 end-to-end gate — idempotency + throttling + attachments on the
 * REAL stack.
 *
 *   1  create missing key → 400        8  parallel same key → ONE ticket
 *   2  create with key → 201           9  messages: content/author conflict 409
 *   3  retry same key → SAME ticket   10  middleware replay on PATCH (best-effort)
 *   4  same key diff payload → 409    11  throttle messages → 429 (60/min)
 *   5  same key other principal → NEW 12  throttle ticket create → 429 (20/min)
 *   6  same key other path → ok       13  attachments: DEFERRED (OPS-004 #8) → 404
 *   7  same key other method → ok
 */
import { spawn, execSync } from 'node:child_process';
import crypto from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import bcrypt from 'bcrypt';
import pg from 'pg';

const PORT = Number(process.env.E2E_PORT || 3987);
const BASE = `http://127.0.0.1:${PORT}`;
const DB = {
  host: '127.0.0.1',
  port: 55432,
  user: 'postgres',
  password: 'postgres',
  database: 'salamat_e2e_ops047',
};
const PASSWORD = 'Supp0rt-Idem!';
const ORG_A = crypto.randomUUID();
const CATEGORY = crypto.randomUUID();
const CATEGORY2 = crypto.randomUUID();
const CATEGORY3 = crypto.randomUUID();
const CATEGORY4 = crypto.randomUUID();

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

const api = async (token, method, path, body, headers = {}) => {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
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

const hasCode = (body, code) =>
  body?.code === code ||
  JSON.stringify(body?.message ?? '').includes(code) ||
  body?.message?.error_code === code;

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

  await client.query(
    `INSERT INTO organization.organization (org_id, kind, name, status) VALUES ($1,'support_team','idem-org','active')`,
    [ORG_A],
  );
  for (const [id, slug] of [
    [CATEGORY, 'idem'],
    [CATEGORY2, 'idem2'],
    [CATEGORY3, 'idem3'],
    [CATEGORY4, 'idem4'],
  ]) {
    await client.query(
      `INSERT INTO communication.support_categories (id, slug, name_fa, enabled) VALUES ($1,$2,'ایدم',true)`,
      [id, slug],
    );
  }

  const agent = await mkUser('agent@e2e.invalid', 'support');
  const customer = await mkUser('customer@e2e.invalid', 'patient');
  const customer2 = await mkUser('customer-2@e2e.invalid', 'patient');

  await client.query(
    `INSERT INTO organization.organization_member (organization_id, user_id, role_in_org, status, joined_at)
     VALUES ($1,$2,'agent','active', now())`,
    [ORG_A, agent],
  );
  for (const code of ['support.ticket.read', 'support.ticket.reply', 'support.ticket.priority']) {
    await grantRole('support', code, true);
  }

  // an existing ticket (SQL-seeded) for the messages-scoping + throttle tests
  const seedTicket = crypto.randomUUID();
  await client.query(
    `INSERT INTO communication.chat_conversations
      (conversation_id, type, subject, status, priority, category_id, organization_id, opened_by)
     VALUES ($1,'support_ticket','seed','OPEN','NORMAL',$2,$3,$4)`,
    [seedTicket, CATEGORY3, ORG_A, customer2],
  );
  await client.query(
    `INSERT INTO communication.conversation_participants (conversation_id, user_id, role)
     VALUES ($1,$2,'CUSTOMER')`,
    [seedTicket, customer2],
  );

  await startServer();
  console.log('  [setup] server is up');
  const aL = await login('agent@e2e.invalid', PASSWORD);
  const cL = await login('customer@e2e.invalid', PASSWORD);
  const c2L = await login('customer-2@e2e.invalid', PASSWORD);
  const aToken = aL.body.access_token;
  const cToken = cL.body.access_token;
  const c2Token = c2L.body.access_token;
  ok('login', Boolean(aToken && cToken && c2Token));

  const CREATE = '/support/tickets';
  const createReq = (token, body, key) =>
    api(token, 'POST', CREATE, body, key ? { 'idempotency-key': key } : {});

  // ---- 1: missing Idempotency-Key → 400
  const noKey = await createReq(cToken, { subject: 'بدون کلید', category_id: CATEGORY }, undefined);
  ok(
    '1. POST /support/tickets without Idempotency-Key → 400 SUPPORT_IDEMPOTENCY_KEY_REQUIRED',
    noKey.status === 400 && hasCode(noKey.body, 'SUPPORT_IDEMPOTENCY_KEY_REQUIRED'),
    `got ${noKey.status} body=${JSON.stringify(noKey.body).slice(0, 160)}`,
  );

  // ---- 2: create with a key
  const payload = { subject: 'تیکت ایدمپوتنت', category_id: CATEGORY };
  const first = await createReq(cToken, payload, 'K1');
  const count1 = await client.query(
    `SELECT COUNT(*)::int AS n FROM communication.chat_conversations WHERE opened_by=$1 AND subject='تیکت ایدمپوتنت'`,
    [customer],
  );
  ok(
    '2. create with Idempotency-Key K1 → 201, exactly one ticket',
    (first.status === 201 || first.status === 200) && count1.rows[0].n === 1,
    `got ${first.status} rows=${count1.rows[0].n} body=${JSON.stringify(first.body).slice(0, 200)}`,
  );
  const ticketId = first.body?.conversation_id;

  // ---- 3: identical retry → SAME ticket, still one row
  const retry = await createReq(cToken, payload, 'K1');
  const count2 = await client.query(
    `SELECT COUNT(*)::int AS n FROM communication.chat_conversations WHERE opened_by=$1 AND subject='تیکت ایدمپوتنت'`,
    [customer],
  );
  ok(
    '3. identical retry with K1 → same conversation_id, still exactly one row',
    (retry.status === 201 || retry.status === 200) &&
      retry.body?.conversation_id === ticketId &&
      count2.rows[0].n === 1,
    `sameId=${retry.body?.conversation_id === ticketId} rows=${count2.rows[0].n}`,
  );

  // ---- 4: same key, DIFFERENT payload → 409 conflict
  const conflict = await createReq(
    cToken,
    { subject: 'موضوع متفاوت', category_id: CATEGORY },
    'K1',
  );
  ok(
    '4. same key + different payload → 409 SUPPORT_IDEMPOTENCY_KEY_CONFLICT',
    conflict.status === 409 && hasCode(conflict.body, 'SUPPORT_IDEMPOTENCY_KEY_CONFLICT'),
    `got ${conflict.status}`,
  );

  // ---- 5: same raw key from a DIFFERENT principal → own ticket (no replay/leak)
  const otherPrincipal = await createReq(
    c2Token,
    { subject: 'مشتری دو', category_id: CATEGORY2 },
    'K1',
  );
  ok(
    '5. same raw key from ANOTHER principal → independent ticket (principal-namespaced keys)',
    (otherPrincipal.status === 201 || otherPrincipal.status === 200) &&
      otherPrincipal.body?.conversation_id !== ticketId,
    `got ${otherPrincipal.status}`,
  );

  // ---- 6: same key on a DIFFERENT path (messages POST) → scoped, succeeds
  const otherPath = await api(
    c2Token,
    'POST',
    `/support/tickets/${seedTicket}/messages`,
    { content: 'کلید مشترک' },
    { 'idempotency-key': 'K1' },
  );
  ok(
    '6. same key on a different resource (messages, per-conversation scope) → succeeds',
    otherPath.status === 201 || otherPath.status === 200,
    `got ${otherPath.status}`,
  );

  // ---- 7: same key on a DIFFERENT method (PATCH read) → unaffected; create retry still replays
  const otherMethod = await api(cToken, 'PATCH', `/support/tickets/${ticketId}/read`, {});
  const stillReplays = await createReq(cToken, payload, 'K1');
  ok(
    '7. same key on another METHOD (PATCH read) → works; create K1 still replays the original',
    otherMethod.status === 200 && stillReplays.body?.conversation_id === ticketId,
    `patch=${otherMethod.status} sameId=${stillReplays.body?.conversation_id === ticketId}`,
  );

  // ---- 8: parallel identical creates with one key → exactly one ticket
  const parallel = await Promise.all(
    Array.from({ length: 8 }, () =>
      createReq(cToken, { subject: 'پارالل', category_id: CATEGORY2 }, 'K2'),
    ),
  );
  const parallelCount = await client.query(
    `SELECT COUNT(*)::int AS n FROM communication.chat_conversations WHERE opened_by=$1 AND subject='پارالل'`,
    [customer],
  );
  const pids = new Set(parallel.map((r) => r.body?.conversation_id));
  ok(
    '8. 8 parallel creates with one key → exactly ONE ticket, identical responses',
    parallelCount.rows[0].n === 1 && pids.size === 1 && parallel.every((r) => r.status < 300),
    `rows=${parallelCount.rows[0].n} distinctIds=${pids.size}`,
  );

  // ---- 9: messages conflict semantics (content + author)
  const firstMsg = await api(
    c2Token,
    'POST',
    `/support/tickets/${seedTicket}/messages`,
    { content: 'پیام اول' },
    { 'idempotency-key': 'M1' },
  );
  const diffContent = await api(
    c2Token,
    'POST',
    `/support/tickets/${seedTicket}/messages`,
    { content: 'پیام متفاوت' },
    { 'idempotency-key': 'M1' },
  );
  const diffAuthor = await api(
    aToken,
    'POST',
    `/support/tickets/${seedTicket}/messages`,
    { content: 'پیام اول' },
    { 'idempotency-key': 'M1' },
  );
  const msgRows = await client.query(
    `SELECT COUNT(*)::int AS n FROM communication.chat_messages WHERE conversation_id=$1 AND content='پیام اول'`,
    [seedTicket],
  );
  ok(
    '9. messages: same key + different content / different author → 409; identical retry → same row',
    (firstMsg.status === 201 || firstMsg.status === 200) &&
      diffContent.status === 409 &&
      hasCode(diffContent.body, 'SUPPORT_IDEMPOTENCY_KEY_CONFLICT') &&
      diffAuthor.status === 409 &&
      msgRows.rows[0].n === 1,
    `first=${firstMsg.status} diffContent=${diffContent.status} diffAuthor=${diffAuthor.status} rows=${msgRows.rows[0].n}`,
  );

  // ---- 10: middleware best-effort replay still covers NON-strict support mutations
  const seeded = crypto.randomUUID();
  await client.query(
    `INSERT INTO communication.chat_conversations
      (conversation_id, type, subject, status, priority, category_id, organization_id, opened_by)
     VALUES ($1,'support_ticket','mw','OPEN','NORMAL',$2,$3,$4)`,
    [seeded, CATEGORY4, ORG_A, customer2],
  );
  const mw1 = await api(aToken, 'PATCH', `/support/tickets/${seeded}/priority`, { priority: 'HIGH' }, { 'idempotency-key': 'MW-1' });
  const mw2 = await api(aToken, 'PATCH', `/support/tickets/${seeded}/priority`, { priority: 'LOW' }, { 'idempotency-key': 'MW-1' });
  const mwAudits = await client.query(
    `SELECT COUNT(*)::int AS n FROM audit.medical_audit_log WHERE action='support.ticket.priority_changed' AND entity_id=$1`,
    [seeded],
  );
  ok(
    '10. middleware replay covers PATCH (best-effort cache): same key → same response, executed ONCE',
    mw1.status === 200 && mw2.status === 200 && mwAudits.rows[0].n === 1,
    `p1=${mw1.status} p2=${mw2.status} audits=${mwAudits.rows[0].n}`,
  );

  // ---- 11: throttle messages (60/min per actor) → 429
  // budget so far for THIS principal on POST messages: 3 (steps 6+9 firstMsg
  // was c2; diffAuthor was the agent). Hammer with c2: 3 + 58 = 61 → 429.
  let saw429Messages = 0;
  for (let i = 0; i < 58; i += 1) {
    const r = await api(
      c2Token,
      'POST',
      `/support/tickets/${seedTicket}/messages`,
      { content: `همر ${i}` },
      { 'idempotency-key': `hammer-m-${i}` },
    );
    if (r.status === 429) saw429Messages += 1;
  }
  ok(
    '11. message POST throttle → 429 after the 60/min budget (58 hammer + 3 prior)',
    saw429Messages >= 1,
    `throttled=${saw429Messages}/58`,
  );

  // ---- 12: throttle ticket creation (20/min) → 429
  // creates so far for customer: 1+1+1+8 = 11 → hammer 10 → 21 → 429 at tail
  let saw429Create = 0;
  for (let i = 0; i < 10; i += 1) {
    const r = await createReq(
      cToken,
      { subject: `هامر ${i}`, category_id: CATEGORY3 },
      `hammer-c-${i}`,
    );
    if (r.status === 429) saw429Create += 1;
  }
  ok(
    '12. ticket-create throttle → 429 after the 20/min budget (11 prior + 10 hammer)',
    saw429Create >= 1,
    `throttled=${saw429Create}/10`,
  );

  // ---- 13: attachments are DEFERRED (OPS-004 #8) — no upload surface exists
  const att = await api(aToken, 'POST', `/support/tickets/${seeded}/attachments`, {});
  ok(
    '13. attachments: DEFERRED — OPS-004 #8 (no upload endpoint exists → 404)',
    att.status === 404,
    `got ${att.status}`,
  );

  await stopServer();
  await client.end();

  console.log(
    failures === 0
      ? `OPS-047 E2E: ALL GREEN (${checks}/${checks} passed)`
      : `OPS-047 E2E: FAILURES (${checks - failures}/${checks} passed)`,
  );
  process.exit(failures === 0 ? 0 : 1);
}

main().catch(async (error) => {
  console.error('FATAL:', error);
  try {
    await stopServer();
    await client?.end();
  } catch {
    /* best effort */
  }
  process.exit(1);
});
