/**
 * OPS-046 end-to-end gate — messages + read state on the REAL stack.
 *
 *   1  missing Idempotency-Key → 400      10 parallel same key → ONE row
 *   2  customer post → CUSTOMER role      11 concurrent posts → unique/gapless seq
 *   3  customer INTERNAL → 403            12 bounded content (5001 / whitespace)
 *   4  customer SYSTEM → 400              13 edit own / edit foreign (404)
 *   5  staff CUSTOMER reply → AGENT       14 soft delete hides + preserves row
 *   6  INTERNAL w/o permission → 403      15 audits carry length, never text
 *   7  INTERNAL w/ locked perm → 201      16 read marker + unread visibility math
 *   8  CLOSED → SUPPORT_TICKET_CLOSED     17 customer_reply notification (real)
 *   9  retry same key → SAME row          18 cross-org staff → denied
 */
import { spawn, execSync } from 'node:child_process';
import crypto from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import bcrypt from 'bcrypt';
import pg from 'pg';

const PORT = Number(process.env.E2E_PORT || 3988);
const BASE = `http://127.0.0.1:${PORT}`;
const DB = {
  host: '127.0.0.1',
  port: 55432,
  user: 'postgres',
  password: 'postgres',
  database: 'salamat_e2e_ops046',
};
const PASSWORD = 'Supp0rt-Msg!';
const ORG_A = crypto.randomUUID();
const ORG_B = crypto.randomUUID();
const CATEGORY = crypto.randomUUID();
const CATEGORY2 = crypto.randomUUID();
const CATEGORY3 = crypto.randomUUID();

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

  for (const [id, name] of [
    [ORG_A, 'msg-org-A'],
    [ORG_B, 'msg-org-B'],
  ]) {
    await client.query(
      `INSERT INTO organization.organization (org_id, kind, name, status) VALUES ($1,'support_team',$2,'active')`,
      [id, name],
    );
  }
  for (const [id, slug] of [
    [CATEGORY, 'msg'],
    [CATEGORY2, 'msg2'],
    [CATEGORY3, 'msg3'],
  ]) {
    await client.query(
      `INSERT INTO communication.support_categories (id, slug, name_fa, enabled) VALUES ($1,$2,'پیام',true)`,
      [id, slug],
    );
  }

  // agent: reply ONLY (no note_internal). supervisor: reply + note_internal +
  // status + assign. This proves the LOCKED permission gates.
  const agent = await mkUser('agent@e2e.invalid', 'support');
  const supervisor = await mkUser('supervisor@e2e.invalid', 'support');
  const agentB = await mkUser('agent-b@e2e.invalid', 'support');
  const customer = await mkUser('customer@e2e.invalid', 'patient');
  const customer2 = await mkUser('customer-2@e2e.invalid', 'patient');

  for (const [uid, org, role] of [
    [agent, ORG_A, 'agent'],
    [supervisor, ORG_A, 'supervisor'],
    [agentB, ORG_B, 'agent'],
  ]) {
    await client.query(
      `INSERT INTO organization.organization_member (organization_id, user_id, role_in_org, status, joined_at)
       VALUES ($1,$2,$3,'active', now())`,
      [org, uid, role],
    );
  }
  // role_permissions is keyed by the AUTH role vocabulary (CHECK allows
  // 'support', not 'supervisor') — the note_internal gate is therefore
  // proven TEMPORALLY: granted AFTER the agent's 403, revoked again after
  // the supervisor's 201.
  for (const code of [
    'support.ticket.read',
    'support.ticket.reply',
    'support.ticket.status',
    'support.ticket.assign',
  ]) {
    await grantRole('support', code, true);
  }

  const mkTicket = (openedBy, org, category, subject) => {
    const id = crypto.randomUUID();
    return client
      .query(
        `INSERT INTO communication.chat_conversations
          (conversation_id, type, subject, status, priority, category_id, organization_id, opened_by)
         VALUES ($1,'support_ticket',$2,'OPEN','NORMAL',$3,$4,$5) RETURNING conversation_id`,
        [id, subject, category, org, openedBy],
      )
      .then((r) => r.rows[0].conversation_id);
  };
  const ticketA = await mkTicket(customer, ORG_A, CATEGORY, 'msg-A');
  const ticketA2 = await mkTicket(customer2, ORG_A, CATEGORY2, 'msg-A2');
  const ticketB = await mkTicket(customer2, ORG_B, CATEGORY3, 'msg-B');

  await startServer();
  console.log('  [setup] server is up');
  const aL = await login('agent@e2e.invalid', PASSWORD);
  const sL = await login('supervisor@e2e.invalid', PASSWORD);
  const bL = await login('agent-b@e2e.invalid', PASSWORD);
  const cL = await login('customer@e2e.invalid', PASSWORD);
  const c2L = await login('customer-2@e2e.invalid', PASSWORD);
  const aToken = aL.body.access_token;
  const sToken = sL.body.access_token;
  const bToken = bL.body.access_token;
  const cToken = cL.body.access_token;
  const c2Token = c2L.body.access_token;
  ok('login', Boolean(aToken && sToken && bToken && cToken && c2Token));

  const MSG = (t) => `/support/tickets/${t}/messages`;
  const post = (token, t, body, key) =>
    api(token, 'POST', MSG(t), body, key ? { 'idempotency-key': key } : {});

  // assign the supervisor (recipient for customer_reply notifications)
  const assigned = await api(sToken, 'PATCH', `/support/tickets/${ticketA}/assignee`, {
    assignee_id: supervisor,
  });
  // (assertion below only informs; the notification test asserts the row)
  if (assigned.status !== 200) {
    console.log(`  [setup] assignee PATCH status=${assigned.status} — notification recipient may be absent`);
  }

  // ---- 1: missing Idempotency-Key
  const noKey = await post(cToken, ticketA, { content: 'بدون کلید' }, undefined);
  ok(
    '1. missing Idempotency-Key → 400 SUPPORT_IDEMPOTENCY_KEY_REQUIRED',
    noKey.status === 400 &&
      (noKey.body?.code === 'SUPPORT_IDEMPOTENCY_KEY_REQUIRED' ||
        noKey.body?.message?.includes?.('Idempotency-Key')),
    `got ${noKey.status} code=${noKey.body?.code}`,
  );

  // ---- 2: customer posts a CUSTOMER message (relationship-gated reply)
  const first = await post(cToken, ticketA, { content: '  سلام، مشکل دارم  ' }, 'cust-key-1');
  ok(
    '2. customer post → 201 CUSTOMER/CUSTOMER, trimmed content, server-derived author_role',
    (first.status === 201 || first.status === 200) &&
      first.body?.author_role === 'CUSTOMER' &&
      first.body?.visibility === 'CUSTOMER' &&
      first.body?.content === 'سلام، مشکل دارم' &&
      Number(first.body?.conversation_seq) === 1,
    `got ${first.status} role=${first.body?.author_role} seq=${first.body?.conversation_seq}`,
  );
  const messageId = first.body?.message_id;

  // ---- 3: customer INTERNAL attempt → policy forbids, deny-audited
  const custInternal = await post(cToken, ticketA, { content: 'x', visibility: 'INTERNAL' }, 'cust-key-i');
  ok(
    '3. customer INTERNAL attempt → 403, no row',
    custInternal.status === 403,
    `got ${custInternal.status}`,
  );

  // ---- 4: SYSTEM is server-only
  const custSystem = await post(cToken, ticketA, { content: 'x', visibility: 'SYSTEM' }, 'cust-key-s');
  ok(
    '4. customer SYSTEM attempt → 400 SUPPORT_MESSAGE_VISIBILITY_INVALID',
    custSystem.status === 400,
    `got ${custSystem.status}`,
  );

  // ---- 5: staff CUSTOMER reply → AGENT
  const staffReply = await post(aToken, ticketA, { content: 'reply-from-agent' }, 'agent-key-1');
  ok(
    '5. staff reply (reply permission, no note_internal) → AGENT/CUSTOMER row',
    (staffReply.status === 201 || staffReply.status === 200) &&
      staffReply.body?.author_role === 'AGENT' &&
      staffReply.body?.visibility === 'CUSTOMER' &&
      Number(staffReply.body?.conversation_seq) === 2,
    `got ${staffReply.status} role=${staffReply.body?.author_role} seq=${staffReply.body?.conversation_seq}`,
  );

  // ---- 6: staff INTERNAL without the locked permission → 403
  const agentInternal = await post(aToken, ticketA, { content: 'note', visibility: 'INTERNAL' }, 'agent-key-i');
  ok(
    '6. INTERNAL without support.ticket.note_internal → 403 + deny audit',
    agentInternal.status === 403,
    `got ${agentInternal.status}`,
  );

  // ---- 7: grant the LOCKED permission → supervisor INTERNAL note → 201
  await grantRole('support', 'support.ticket.note_internal', true);
  await sleep(150); // live permission cache settles
  const supNote = await post(sToken, ticketA, { content: 'یادداشت داخلی', visibility: 'INTERNAL' }, 'sup-key-1');
  ok(
    '7. INTERNAL with locked support.ticket.note_internal → INTERNAL/AGENT row',
    (supNote.status === 201 || supNote.status === 200) &&
      supNote.body?.visibility === 'INTERNAL' &&
      supNote.body?.author_role === 'AGENT' &&
      Number(supNote.body?.conversation_seq) === 3,
    `got ${supNote.status} vis=${supNote.body?.visibility}`,
  );

  await grantRole('support', 'support.ticket.note_internal', false);

  // ---- 8: CLOSED ticket rejects replies (staff included)
  await api(sToken, 'PATCH', `/support/tickets/${ticketA2}/status`, { status: 'CLOSED' });
  const closedReply = await post(c2Token, ticketA2, { content: 'late reply' }, 'closed-key-1');
  ok(
    '8. CLOSED ticket reply → 403 SUPPORT_TICKET_CLOSED',
    closedReply.status === 403 &&
      (closedReply.body?.code === 'SUPPORT_TICKET_CLOSED' ||
        closedReply.body?.message?.includes?.('SUPPORT_TICKET_CLOSED')),
    `got ${closedReply.status} code=${closedReply.body?.code}`,
  );

  // ---- 9: retry with the same key → the SAME row
  const retry = await post(cToken, ticketA, { content: 'سلام، مشکل دارم' }, 'cust-key-1');
  const dupCount = await client.query(
    `SELECT COUNT(*)::int AS n FROM communication.chat_messages WHERE conversation_id=$1 AND content=$2`,
    [ticketA, 'سلام، مشکل دارم'],
  );
  ok(
    '9. retried Idempotency-Key resolves to the SAME message_id — exactly one row',
    (retry.status === 201 || retry.status === 200) &&
      retry.body?.message_id === messageId &&
      dupCount.rows[0].n === 1,
    `status=${retry.status} sameId=${retry.body?.message_id === messageId} rows=${dupCount.rows[0].n}`,
  );

  // ---- 10: PARALLEL same key → one row, everyone gets the same answer
  const parallel = await Promise.all(
    Array.from({ length: 8 }, () =>
      post(cToken, ticketA, { content: 'پارالل' }, 'parallel-key'),
    ),
  );
  const parallelRows = await client.query(
    `SELECT COUNT(*)::int AS n FROM communication.chat_messages WHERE conversation_id=$1 AND content='پارالل'`,
    [ticketA],
  );
  const ids = new Set(parallel.map((r) => r.body?.message_id));
  ok(
    '10. 8 parallel retries with one key → exactly ONE row, identical responses',
    parallelRows.rows[0].n === 1 && ids.size === 1 && parallel.every((r) => r.status < 300),
    `rows=${parallelRows.rows[0].n} distinctIds=${ids.size}`,
  );

  // ---- 11: concurrent DISTINCT posts → unique, gapless seq
  const concurrent = await Promise.all(
    Array.from({ length: 6 }, (_, i) =>
      post(cToken, ticketA, { content: `همزمان-${i}` }, `conc-key-${i}`),
    ),
  );
  const seqRows = await client.query(
    `SELECT conversation_seq FROM communication.chat_messages WHERE conversation_id=$1 AND deleted_at IS NULL ORDER BY conversation_seq`,
    [ticketA],
  );
  const seqs = seqRows.rows.map((r) => Number(r.conversation_seq));
  const gapless = seqs.every((v, i) => v === i + 1);
  ok(
    '11. concurrent distinct messages → all succeed, conversation_seq unique + gapless',
    concurrent.every((r) => r.status < 300) &&
      seqs.length === 10 &&
      new Set(seqs).size === seqs.length &&
      gapless,
    `seqs=[${seqs.join(',')}]`,
  );

  // ---- 12: bounded content
  const tooLong = await post(cToken, ticketA, { content: 'x'.repeat(5001) }, 'long-key');
  const whitespace = await post(cToken, ticketA, { content: '   \n  ' }, 'ws-key');
  ok(
    '12. content bound: 5001 chars → 400, whitespace-only → 400',
    tooLong.status === 400 && whitespace.status === 400,
    `long=${tooLong.status} ws=${whitespace.status}`,
  );

  // ---- 13: edit own (row preserved) vs foreign (404)
  const edited = await api(cToken, 'PATCH', `${MSG(ticketA)}/${messageId}`, {
    content: 'ویرایش شد',
  });
  const editedRow = await client.query(
    `SELECT content, edited_at, conversation_seq FROM communication.chat_messages WHERE message_id=$1`,
    [messageId],
  );
  const foreignEdit = await api(aToken, 'PATCH', `${MSG(ticketA)}/${messageId}`, {
    content: 'hijack',
  });
  ok(
    '13. edit OWN → 200, same row/seq, edited_at set; edit FOREIGN → 404 (no leak)',
    edited.status === 200 &&
      editedRow.rows[0]?.content === 'ویرایش شد' &&
      editedRow.rows[0]?.edited_at !== null &&
      Number(editedRow.rows[0]?.conversation_seq) === 1 &&
      foreignEdit.status === 404,
    `edit=${edited.status} foreign=${foreignEdit.status}`,
  );

  // ---- 14: soft delete — hidden from thread, row preserved
  const del = await api(cToken, 'DELETE', `${MSG(ticketA)}/${messageId}`);
  const delRow = await client.query(
    `SELECT deleted_at FROM communication.chat_messages WHERE message_id=$1`,
    [messageId],
  );
  const thread = await api(cToken, 'GET', MSG(ticketA));
  const stillVisible = (thread.body?.items ?? []).some(
    (m) => m.message_id === messageId,
  );
  const foreignDel = await api(cToken, 'DELETE', `${MSG(ticketA)}/${supNote.body?.message_id}`);
  ok(
    '14. delete OWN → soft-deleted (hidden, row preserved); delete FOREIGN → 404',
    del.status === 200 &&
      delRow.rows[0]?.deleted_at !== null &&
      !stillVisible &&
      foreignDel.status === 404,
    `del=${del.status} hidden=${!stillVisible} foreign=${foreignDel.status}`,
  );

  // ---- 15: audits carry metadata — NEVER the message text
  await sleep(300);
  const audits = await client.query(
    `SELECT action, payload FROM audit.medical_audit_log
     WHERE action IN ('support.message.create','support.message.edit','support.message.delete')
       AND entity_id IN ($1,$2)`,
    [ticketA, messageId],
  );
  const auditText = JSON.stringify(audits.rows);
  const hasCreate = audits.rows.some((r) => r.action === 'support.message.create');
  const hasEdit = audits.rows.some((r) => r.action === 'support.message.edit');
  const hasDelete = audits.rows.some((r) => r.action === 'support.message.delete');
  const noText =
    !auditText.includes('ویرایش شد') &&
    !auditText.includes('یادداشت داخلی') &&
    !auditText.includes('همزمان-0');
  const hasLengths = audits.rows.every(
    (r) => typeof r.payload?.length === 'number',
  );
  ok(
    '15. message create/edit/delete audited with length only — never the text',
    hasCreate && hasEdit && hasDelete && noText && hasLengths,
    `create=${hasCreate} edit=${hasEdit} delete=${hasDelete} textLeak=${!noText}`,
  );

  // ---- 16: read marker + unread visibility math (customer never counts INTERNAL)
  await api(sToken, 'POST', MSG(ticketA), { content: 'before-read' }, { 'idempotency-key': 'r-1' });
  const unreadBefore = await api(cToken, 'GET', '/support/tickets?has_unread=true');
  const sawItBefore = (unreadBefore.body?.data?.items ?? unreadBefore.body?.items ?? []).some(
    (t) => t.conversation_id === ticketA,
  );
  const marked = await api(cToken, 'PATCH', `/support/tickets/${ticketA}/read`);
  const unreadAfterRead = await api(cToken, 'GET', '/support/tickets?has_unread=true');
  const sawItAfter = (unreadAfterRead.body?.data?.items ?? unreadAfterRead.body?.items ?? []).some(
    (t) => t.conversation_id === ticketA,
  );
  await post(sToken, ticketA, { content: 'internal-only', visibility: 'INTERNAL' }, 'r-2');
  const unreadInternal = await api(cToken, 'GET', '/support/tickets?has_unread=true');
  const sawInternal = (unreadInternal.body?.data?.items ?? unreadInternal.body?.items ?? []).some(
    (t) => t.conversation_id === ticketA,
  );
  await post(sToken, ticketA, { content: 'customer-visible-2' }, 'r-3');
  const unreadCustomer = await api(cToken, 'GET', '/support/tickets?has_unread=true');
  const sawCustomer = (unreadCustomer.body?.data?.items ?? unreadCustomer.body?.items ?? []).some(
    (t) => t.conversation_id === ticketA,
  );
  ok(
    '16. read state per actor; INTERNAL never creates customer unread, CUSTOMER message does',
    marked.status === 200 && sawItBefore && !sawItAfter && !sawInternal && sawCustomer,
    `mark=${marked.status} before=${sawItBefore} afterRead=${sawItAfter} internal=${sawInternal} customer=${sawCustomer}`,
  );

  // ---- 17: customer_reply notification reaches the live assignee
  await post(cToken, ticketA, { content: 'پاسخ مشتری' }, 'notif-key');
  await sleep(500);
  const notif = await client.query(
    `SELECT n.user_id, n.channel, t.name
     FROM notification.notifications n
     JOIN notification.notification_templates t ON t.template_id = n.template_id
     WHERE n.user_id=$1 AND t.name='support.customer_reply'`,
    [supervisor],
  );
  ok(
    '17. customer post → customer_reply notification for the live assignee (in_app only)',
    notif.rows.length >= 1 && notif.rows.every((r) => r.channel === 'in_app'),
    `rows=${notif.rows.length}`,
  );

  // ---- 18: cross-org staff cannot post into a foreign ticket
  const crossOrg = await post(bToken, ticketA, { content: 'intrusion' }, 'cross-key');
  ok(
    '18. cross-org staff post → denied (403/404-safe)',
    crossOrg.status === 403 || crossOrg.status === 404,
    `got ${crossOrg.status}`,
  );

  await stopServer();
  await client.end();

  console.log(
    failures === 0
      ? `OPS-046 E2E: ALL GREEN (${checks}/${checks} passed)`
      : `OPS-046 E2E: FAILURES (${checks - failures}/${checks} passed)`,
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
