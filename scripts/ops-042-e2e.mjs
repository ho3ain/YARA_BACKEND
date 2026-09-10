/**
 * OPS-042 end-to-end gate — lifecycle + transactional audit + concurrency.
 *
 *   1. valid transition (OPEN→IN_PROGRESS) → 200, audit + domain-history row
 *   2. invalid transition (NEW→RESOLVED direct) → 400 INVALID_TICKET_TRANSITION
 *   3. two concurrent clients transition the same ticket → first 200,
 *      second 409 TICKET_CHANGED
 *   4. the audit row matches the SUCCESSFUL transition exactly (before/after)
 *   5. a failed/invalid transition creates NO success audit and no history
 *   6. resolve without resolution_summary → 400 RESOLUTION_SUMMARY_REQUIRED
 *   7. resolve with summary → resolved_at set + summary persisted
 *   8. reopen after the 7-day window → 400 TICKET_REOPEN_WINDOW_EXPIRED
 *   9. reopen inside the window: agent → 403 (supervisor-only);
 *      supervisor → 200 and resolved_at cleared
 *  10. unauthorized transition → 403 (permission + policy)
 *  11. escalate by agent → 403 SUPPORT_FORBIDDEN; by supervisor → 200
 *  12. FAILED transition (409) writes no success audit row
 */
import { spawn, execSync } from 'node:child_process';
import crypto from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import bcrypt from 'bcrypt';
import pg from 'pg';

const PORT = Number(process.env.E2E_PORT || 3997);
const BASE = `http://127.0.0.1:${PORT}`;
const DB = { host: '127.0.0.1', port: 55432, user: 'postgres', password: 'postgres', database: 'salamat_e2e_ops042' };
const PASSWORD = 'L1fecycle-E2E!';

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

async function login(email) {
  const res = await fetch(`${BASE}/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: PASSWORD }),
  });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}

const api = (token, method, path, payload) =>
  fetch(`${BASE}${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: payload ? JSON.stringify(payload) : undefined,
  }).then(async (res) => ({ status: res.status, body: await res.json().catch(() => ({})) }));

const mkUser = async (email, role) => {
  const id = crypto.randomUUID();
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = await bcrypt.hash(PASSWORD + salt, 12);
  await client.query(
    `INSERT INTO auth.users (user_id, email, phone_number, password_hash, salt, role, status)
     VALUES ($1,$2,$3,$4,$5,$6,'active')`,
    [id, email, '+98' + crypto.randomUUID().slice(0, 10), hash, salt, role],
  );
  return id;
};

const countAudit = async (action, result) =>
  Number(
    (
      await client.query(
        `SELECT count(*) n FROM audit.medical_audit_log WHERE action=$1 AND result=$2`,
        [action, result],
      )
    ).rows[0].n,
  );

async function main() {
  execSync(`PGPASSWORD=${DB.password} psql -h ${DB.host} -p ${DB.port} -U ${DB.user} -d postgres -c "DROP DATABASE IF EXISTS ${DB.database}"`, { stdio: 'ignore' });
  execSync(`PGPASSWORD=${DB.password} psql -h ${DB.host} -p ${DB.port} -U ${DB.user} -d postgres -c "CREATE DATABASE ${DB.database}"`, { stdio: 'ignore' });
  execSync('npm run migration:run', {
    stdio: 'ignore',
    env: { ...process.env, DB_HOST: DB.host, DB_PORT: String(DB.port), DB_USERNAME: DB.user, DB_PASSWORD: DB.password, DB_NAME: DB.database },
  });

  client = new pg.Client(DB);
  await client.connect();

  const org = crypto.randomUUID();
  await client.query(
    `INSERT INTO organization.organization (org_id, kind, name, status) VALUES ($1,'support_team','lifecycle-org','active')`,
    [org],
  );
  const customer = await mkUser('lc-customer@e2e.invalid', 'patient');
  const agent = await mkUser('lc-agent@e2e.invalid', 'support');
  const agent2 = await mkUser('lc-agent2@e2e.invalid', 'support');
  const supervisor = await mkUser('lc-sup@e2e.invalid', 'support');
  for (const [uid, role] of [[agent, 'agent'], [agent2, 'agent'], [supervisor, 'supervisor']]) {
    await client.query(
      `INSERT INTO organization.organization_member (organization_id, user_id, role_in_org, status, joined_at)
       VALUES ($1,$2,$3,'active', now())`,
      [org, uid, role],
    );
  }
  for (const code of ['support.ticket.read', 'support.ticket.status', 'support.ticket.escalate']) {
    await client.query(
      `INSERT INTO auth.role_permissions (role, permission_id)
       SELECT 'support', permission_id FROM auth.permissions WHERE code=$1 ON CONFLICT DO NOTHING`,
      [code],
    );
  }

  const mkTicket = async (status, resolvedAt = null) => {
    const id = crypto.randomUUID();
    await client.query(
      `INSERT INTO communication.chat_conversations (conversation_id, type, subject, status, priority, organization_id, opened_by)
       VALUES ($1,'support_ticket','lifecycle',$2,'NORMAL',$3,$4)`,
      [id, status, org, customer],
    );
    if (resolvedAt) {
      await client.query(`UPDATE communication.chat_conversations SET resolved_at=$2 WHERE conversation_id=$1`, [id, resolvedAt]);
    }
    return id;
  };

  await startServer();
  console.log('  [setup] server is up');

  const agentLogin = await login('lc-agent@e2e.invalid');
  const agent2Login = await login('lc-agent2@e2e.invalid');
  const supLogin = await login('lc-sup@e2e.invalid');
  const agentToken = agentLogin.body.access_token;
  const agent2Token = agent2Login.body.access_token;
  const supToken = supLogin.body.access_token;
  ok('staff logins', agentLogin.status === 200 && agent2Login.status === 200 && supLogin.status === 200);

  // 1) valid transition + audit + history
  const t1 = await mkTicket('OPEN');
  const beforeAudit = await countAudit('support.ticket.status_changed', 'allowed');
  const r1 = await api(agentToken, 'PATCH', `/support/tickets/${t1}/status`, { status: 'IN_PROGRESS' });
  ok('1: OPEN→IN_PROGRESS 200', r1.status === 200 && r1.body.status === 'IN_PROGRESS', `got ${r1.status}`);
  const afterAudit = await countAudit('support.ticket.status_changed', 'allowed');
  ok('1+: exactly one allowed-status audit row', afterAudit - beforeAudit === 1, `delta ${afterAudit - beforeAudit}`);
  const history1 = await client.query(
    `SELECT action, before, after FROM communication.support_ticket_events WHERE ticket_id=$1 ORDER BY created_at`,
    [t1],
  );
  ok('1+: domain history row (before OPEN / after IN_PROGRESS)', history1.rows.length === 1 && history1.rows[0].before.status === 'OPEN' && history1.rows[0].after.status === 'IN_PROGRESS');

  // 2) invalid transition NEW→RESOLVED
  const t2 = await mkTicket('NEW');
  const r2 = await api(agentToken, 'PATCH', `/support/tickets/${t2}/status`, { status: 'RESOLVED', resolution_summary: 'x' });
  ok('2: NEW→RESOLVED = 400 INVALID_TICKET_TRANSITION', r2.status === 400 && r2.body.code === 'INVALID_TICKET_TRANSITION', `got ${r2.status} ${r2.body.code ?? ''}`);

  // 3+4) concurrency: two agents, same expected status
  const t3 = await mkTicket('OPEN');
  const [c1, c2] = await Promise.all([
    api(agentToken, 'PATCH', `/support/tickets/${t3}/status`, { status: 'IN_PROGRESS' }),
    api(agent2Token, 'PATCH', `/support/tickets/${t3}/status`, { status: 'IN_PROGRESS' }),
  ]);
  const statuses = [c1.status, c2.status].sort();
  ok('3: concurrent transition — one 200, one 409 TICKET_CHANGED', statuses.join(',') === '200,409' && (c1.status === 409 ? c1.body.code : c2.body.code) === 'TICKET_CHANGED', JSON.stringify(statuses));

  // 4) audit matches the successful transition
  const successRows = await client.query(
    `SELECT payload, entity_id FROM audit.medical_audit_log WHERE action='support.ticket.status_changed' AND result='allowed' AND entity_id=$1`,
    [t3],
  );
  ok('4: exactly one success audit for the concurrent ticket, payload before=OPEN after=IN_PROGRESS', successRows.rows.length === 1 && successRows.rows[0].payload?.before?.status === 'OPEN' && successRows.rows[0].payload?.after?.status === 'IN_PROGRESS');

  // 5) failed transition → no success audit, no history for t2
  const t2Success = await client.query(`SELECT count(*) n FROM audit.medical_audit_log WHERE action='support.ticket.status_changed' AND result='allowed' AND entity_id=$1`, [t2]);
  const t2History = await client.query(`SELECT count(*) n FROM communication.support_ticket_events WHERE ticket_id=$1`, [t2]);
  ok('5: invalid transition left NO success audit and NO domain history', Number(t2Success.rows[0].n) === 0 && Number(t2History.rows[0].n) === 0);

  // 6) resolve without summary
  const t6 = await mkTicket('OPEN');
  const r6 = await api(agentToken, 'PATCH', `/support/tickets/${t6}/status`, { status: 'RESOLVED' });
  ok('6: resolve without summary = 400 RESOLUTION_SUMMARY_REQUIRED', r6.status === 400 && r6.body.code === 'RESOLUTION_SUMMARY_REQUIRED');

  // 7) resolve with summary
  const r7 = await api(agentToken, 'PATCH', `/support/tickets/${t6}/status`, { status: 'RESOLVED', resolution_summary: 'Fixed by restarting the sync job' });
  ok('7: resolve with summary = 200, resolved_at + summary persisted', r7.status === 200 && Boolean(r7.body.resolved_at));
  const persisted = await client.query(`SELECT resolution_summary, resolved_at FROM communication.chat_conversations WHERE conversation_id=$1`, [t6]);
  ok('7+: summary persisted', persisted.rows[0].resolution_summary === 'Fixed by restarting the sync job');

  // 8) reopen after window (supervisor passes the ROLE gate; the window is
  //    the state machine's business rule)
  const t8 = await mkTicket('RESOLVED', new Date(Date.now() - 8 * 86_400_000));
  const r8 = await api(supToken, 'PATCH', `/support/tickets/${t8}/status`, { status: 'OPEN' });
  ok('8: reopen after 7-day window = 400 TICKET_REOPEN_WINDOW_EXPIRED', r8.status === 400 && r8.body.code === 'TICKET_REOPEN_WINDOW_EXPIRED', `got ${r8.status} ${r8.body.code ?? ''}`);

  // 9) reopen inside window: agent 403 (supervisor-only), supervisor 200
  const t9 = await mkTicket('RESOLVED', new Date(Date.now() - 2 * 86_400_000));
  const r9a = await api(agentToken, 'PATCH', `/support/tickets/${t9}/status`, { status: 'OPEN' });
  ok('9: reopen by agent = 403 SUPPORT_FORBIDDEN', r9a.status === 403 && r9a.body.code === 'SUPPORT_FORBIDDEN', `got ${r9a.status} ${r9a.body.code ?? ''}`);
  const r9s = await api(supToken, 'PATCH', `/support/tickets/${t9}/status`, { status: 'OPEN' });
  ok('9+: reopen by supervisor = 200, resolved_at cleared', r9s.status === 200 && r9s.body.resolved_at === null, `got ${r9s.status}`);

  // 10) unauthorized: a NON-OPENED-BY patient (no permission, no relationship)
  await mkUser('lc-patient@e2e.invalid', 'patient');
  const patientLogin = await login('lc-patient@e2e.invalid');
  const r10 = await api(patientLogin.body.access_token, 'PATCH', `/support/tickets/${t1}/status`, { status: 'CLOSED' });
  ok('10: customer transition = 403 (route permission SUPPORT_PERMISSION_DENIED)', r10.status === 403, `got ${r10.status} ${r10.body.code ?? ''}`);

  // 11) escalation: agent 403, supervisor 200
  const t11 = await mkTicket('IN_PROGRESS');
  const r11a = await api(agentToken, 'PATCH', `/support/tickets/${t11}/status`, { status: 'IN_PROGRESS', escalated: true });
  ok('11: escalate by agent = 403 SUPPORT_FORBIDDEN', r11a.status === 403 && r11a.body.code === 'SUPPORT_FORBIDDEN');
  const r11s = await api(supToken, 'PATCH', `/support/tickets/${t11}/status`, { status: 'IN_PROGRESS', escalated: true });
  ok(`11+: escalate by supervisor — got ${r11s.status} ${JSON.stringify(r11s.body).slice(0,120)}`, r11s.status === 200 && r11s.body.escalated === true);

  // 12) the 409 race wrote NO success audit row for the loser
  const loserId = c1.status === 409 ? agentToken : agent2Token;
  void loserId;
  const loserBody = c1.status === 409 ? c1 : c2;
  const loserRows = await client.query(
    `SELECT count(*) n FROM audit.medical_audit_log WHERE action='support.ticket.status_changed' AND result='allowed' AND payload->'after'->>'status'='IN_PROGRESS' AND entity_id=$1`,
    [t3],
  );
  ok('12: race loser left NO success audit (still exactly 1 for t3)', Number(loserRows.rows[0].n) === 1 && loserBody.status === 409);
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
console.log(failures === 0 ? 'OPS-042 E2E: ALL GREEN' : `OPS-042 E2E: ${failures} FAILURES`);
process.exit(failures === 0 ? 0 : 1);
