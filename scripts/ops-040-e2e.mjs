/**
 * OPS-040 end-to-end gate — Support data model schema verification.
 *
 *   DB1 (migrations):  required tables/columns/CHECKs/FKs/indexes/partial
 *                      uniques EXIST; migration down → up → verify again;
 *   DB2 (backfill):    a legacy conversation (pre-OPS-040 shape) receives
 *                      status='OPEN' (+ CUSTOMER defaults) when migrated;
 *   DB3 (synchronize): entity-driven schema vs migration schema — NO drift
 *                      in the Support domain (columns/types/nullability/
 *                      defaults, CHECKs, entity-declared indexes).
 */
import { execSync } from 'node:child_process';
import pg from 'pg';

const DB = { host: '127.0.0.1', port: 55432, user: 'postgres', password: 'postgres' };
const MIGRATED = 'salamat_e2e_ops040';
const BACKFILL = 'salamat_e2e_ops040b';
const SYNC = 'salamat_e2e_ops040s';
let failures = 0;

const ok = (step, cond, detail = '') => {
  const mark = cond ? 'PASS' : 'FAIL';
  if (!cond) failures += 1;
  console.log(`  [${mark}] ${step}${detail ? ` — ${detail}` : ''}`);
  return cond;
};

const run = (db, cmd, env = {}) => {
  try {
    return execSync(cmd, {
      stdio: 'pipe',
      env: { ...process.env, DB_HOST: DB.host, DB_PORT: String(DB.port), DB_USERNAME: DB.user, DB_PASSWORD: DB.password, DB_NAME: db, ...env },
    });
  } catch (e) {
    console.error('--- cmd failed:', cmd, 'db:', db);
    console.error(String(e.stdout ?? ''));
    console.error(String(e.stderr ?? ''));
    throw e;
  }
};

const migrate = (db) => run(db, 'npm run migration:run');
const revert = (db) => run(db, 'npm run migration:revert');

async function connect(db) {
  const c = new pg.Client({ ...DB, database: db });
  await c.connect();
  return c;
}

const columns = async (client, schema, table) =>
  (
    await client.query(
      `SELECT column_name, data_type, is_nullable, column_default
       FROM information_schema.columns
       WHERE table_schema=$1 AND table_name=$2 ORDER BY ordinal_position`,
      [schema, table],
    )
  ).rows;

const constraints = async (client, schema, table) =>
  (
    await client.query(
      `SELECT conname, pg_get_constraintdef(oid) def
       FROM pg_constraint
       WHERE conrelid = $1::regclass ORDER BY conname`,
      [`${schema}.${table}`],
    )
  ).rows;

const indexes = async (client, schema, table) =>
  (
    await client.query(
      `SELECT indexname, indexdef FROM pg_indexes WHERE schemaname=$1 AND tablename=$2`,
      [schema, table],
    )
  ).rows;

async function verifySupportSchema(client, label) {
  const convCols = await columns(client, 'communication', 'chat_conversations');
  const convNames = convCols.map((c) => c.column_name);
  for (const col of [
    'subject', 'status', 'priority', 'category_id', 'organization_id', 'opened_by',
    'assignee_id', 'first_response_at', 'resolved_at', 'closed_at', 'updated_at',
    'escalated', 'deleted_at', 'type', 'created_at', 'conversation_id',
  ]) {
    ok(`${label}: chat_conversations.${col}`, convNames.includes(col));
  }
  const statusCol = convCols.find((c) => c.column_name === 'status');
  ok(`${label}: status NOT NULL DEFAULT NEW`, statusCol?.is_nullable === 'NO' && (statusCol?.column_default ?? '').includes("'NEW'"));

  const convCons = await constraints(client, 'communication', 'chat_conversations');
  const statusChk = convCons.find((c) => c.conname === 'CHK_support_ticket_status');
  ok(
    `${label}: status CHECK covers all 6 states`,
    Boolean(statusChk) &&
      ['NEW', 'OPEN', 'IN_PROGRESS', 'WAITING_USER', 'RESOLVED', 'CLOSED'].every((s) =>
        statusChk.def.includes(`'${s}'`),
      ),
  );
  ok(`${label}: priority CHECK`, convCons.some((c) => c.conname === 'CHK_support_ticket_priority'));
  ok(`${label}: type CHECK (controlled, single value)`, convCons.some((c) => c.conname === 'CHK_support_conversation_type'));
  ok(`${label}: FK category`, convCons.some((c) => c.conname === 'FK_support_conversations_category'));
  ok(`${label}: FK organization`, convCons.some((c) => c.conname === 'FK_support_conversations_organization'));
  ok(`${label}: FK opened_by`, convCons.some((c) => c.conname === 'FK_support_conversations_opened_by'));
  ok(`${label}: FK assignee`, convCons.some((c) => c.conname === 'FK_support_conversations_assignee'));

  const convIdx = await indexes(client, 'communication', 'chat_conversations');
  for (const idx of [
    'IX_support_conversations_status_updated',
    'IX_support_conversations_assignee_status',
    'IX_support_conversations_org_status',
  ]) {
    ok(`${label}: index ${idx}`, convIdx.some((i) => i.indexname === idx));
  }
  const oneOpen = convIdx.find((i) => i.indexname === 'UQ_support_one_open_case');
  ok(
    `${label}: partial unique ONE open case per (opened_by, category_id)`,
    Boolean(oneOpen) &&
      oneOpen.indexdef.includes('UNIQUE') &&
      ['NEW', 'OPEN', 'IN_PROGRESS', 'WAITING_USER'].every((s) => oneOpen.indexdef.includes(`'${s}'`)) &&
      oneOpen.indexdef.includes('deleted_at IS NULL'),
  );

  const msgCols = await columns(client, 'communication', 'chat_messages');
  const msgNames = msgCols.map((c) => c.column_name);
  for (const col of ['conversation_seq', 'dedupe_key', 'visibility', 'author_role', 'edited_at', 'deleted_at', 'attachment_meta']) {
    ok(`${label}: chat_messages.${col}`, msgNames.includes(col));
  }
  const seqCol = msgCols.find((c) => c.column_name === 'conversation_seq');
  ok(`${label}: conversation_seq is bigint`, seqCol?.data_type === 'bigint');
  const msgCons = await constraints(client, 'communication', 'chat_messages');
  ok(`${label}: visibility CHECK`, msgCons.some((c) => c.conname === 'CHK_support_message_visibility'));
  ok(`${label}: author_role CHECK`, msgCons.some((c) => c.conname === 'CHK_support_message_author_role'));
  const msgIdx = await indexes(client, 'communication', 'chat_messages');
  ok(`${label}: composite (conversation_id, sent_at)`, msgIdx.some((i) => i.indexname === 'IX_support_messages_conversation_sent'));
  ok(`${label}: partial unique dedupe_key`, msgIdx.some((i) => i.indexname === 'UQ_support_message_dedupe' && i.indexdef.includes('UNIQUE')));
  ok(`${label}: partial unique conversation_seq`, msgIdx.some((i) => i.indexname === 'UQ_support_message_seq' && i.indexdef.includes('UNIQUE')));
  ok(`${label}: superseded single sent_at index dropped`, !msgIdx.some((i) => i.indexname === 'IDX_a7f41f6eb6b5d2526800d49583'));

  const partCols = await columns(client, 'communication', 'conversation_participants');
  const partNames = partCols.map((c) => c.column_name);
  ok(`${label}: participants.role`, partNames.includes('role'));
  ok(`${label}: participants.last_read_at`, partNames.includes('last_read_at'));
  const partCons = await constraints(client, 'communication', 'conversation_participants');
  ok(`${label}: participant role CHECK`, partCons.some((c) => c.conname === 'CHK_support_participant_role'));

  const catCols = await columns(client, 'communication', 'support_categories');
  const catNames = catCols.map((c) => c.column_name);
  for (const col of ['id', 'slug', 'name_fa', 'parent_id', 'enabled', 'created_at', 'updated_at']) {
    ok(`${label}: support_categories.${col}`, catNames.includes(col));
  }
  const catCons = await constraints(client, 'communication', 'support_categories');
  ok(`${label}: category slug UNIQUE`, catCons.some((c) => (c.def ?? '').includes('UNIQUE (slug)') || (c.def ?? '').includes('UNIQUE(slug)')));

  const evCols = await columns(client, 'communication', 'support_ticket_events');
  const evNames = evCols.map((c) => c.column_name);
  for (const col of ['id', 'ticket_id', 'actor_id', 'action', 'before', 'after', 'created_at']) {
    ok(`${label}: support_ticket_events.${col}`, evNames.includes(col));
  }
  const evIdx = await indexes(client, 'communication', 'support_ticket_events');
  ok(`${label}: ticket events index`, evIdx.some((i) => i.indexname === 'IX_support_ticket_events_ticket'));
}

function legacyTablesDdl() {
  // the exact pre-OPS-040 shape (baseline migration), for the backfill test
  return `
    CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
    CREATE SCHEMA IF NOT EXISTS communication;
    CREATE TABLE communication.chat_conversations (
      conversation_id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
      type character varying(50) NOT NULL,
      created_at timestamp with time zone DEFAULT now() NOT NULL
    );
    CREATE TABLE communication.chat_messages (
      message_id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
      conversation_id uuid NOT NULL,
      sender_id uuid NOT NULL,
      content text NOT NULL,
      message_type character varying(50) DEFAULT 'text'::character varying NOT NULL,
      sent_at timestamp with time zone DEFAULT now() NOT NULL,
      read_at timestamp with time zone
    );
    CREATE TABLE communication.conversation_participants (
      conversation_id uuid NOT NULL,
      user_id uuid NOT NULL,
      joined_at timestamp with time zone DEFAULT now() NOT NULL
    );
    CREATE INDEX "IDX_1531d800679a2491503c87b47b" ON communication.chat_conversations USING btree (type);
    CREATE INDEX "IDX_3d623662d4ee1219b23cf61e64" ON communication.chat_messages USING btree (conversation_id);
    CREATE INDEX "IDX_9e5fc47ecb06d4d7b84633b171" ON communication.chat_messages USING btree (sender_id);
    CREATE INDEX "IDX_a7f41f6eb6b5d2526800d49583" ON communication.chat_messages USING btree (sent_at);
  `;
}

async function compareDrift() {
  const { createRequire } = await import('node:module');
  const cjsRequire = createRequire(import.meta.url);
  const { dataSourceOptions } = cjsRequire("../dist/src/data-source.js");
  const { DataSource } = cjsRequire('typeorm');
  const ds = new DataSource({
    ...(dataSourceOptions ?? {}),
    migrationsRun: false,
    synchronize: true,
    dropSchema: false,
  });
  // point the sync datasource at the throwaway DB; pre-create the schemas
  // (synchronize builds tables, not schemas — schemas come from migrations)
  const mig = await connect(MIGRATED);
  const schemas = (
    await mig.query(
      `SELECT DISTINCT table_schema s FROM information_schema.tables
       WHERE table_schema NOT IN ('pg_catalog','information_schema','public','typeorm')`,
    )
  ).rows.map((r) => r.s);
  await mig.end();
  ds.setOptions({ ...ds.options, database: SYNC, migrations: [], subscribers: [] });
  const pre = await connect(SYNC);
  for (const schema of schemas) {
    await pre.query(`CREATE SCHEMA IF NOT EXISTS "${schema}"`);
  }
  await pre.end();
  await ds.initialize();
  await ds.synchronize();
  await ds.destroy();

  const a = await connect(MIGRATED);
  const b = await connect(SYNC);

  const shape = async (client, schema, table) => {
    const cols = (await columns(client, schema, table)).map((c) => `${c.column_name}:${c.data_type}:${c.is_nullable}:${(c.column_default ?? '').replace(/[0-9a-f-]{36}/g, '<uuid>')}`);
    const checks = (await constraints(client, schema, table))
      .filter((c) => c.def.startsWith('CHECK'))
      .map((c) => c.conname);
    return { cols, checks };
  };

  for (const [schema, table] of [
    ['communication', 'chat_conversations'],
    ['communication', 'chat_messages'],
    ['communication', 'conversation_participants'],
    ['communication', 'support_categories'],
    ['communication', 'support_ticket_events'],
  ]) {
    const m = await shape(a, schema, table);
    const s2 = await shape(b, schema, table);
    // physical column order differs by construction (migrations ADD COLUMN
    // at the end); drift = same column SET with same type/nullability/default
    ok(
      `drift: ${schema}.${table} columns identical`,
      JSON.stringify([...m.cols].sort()) === JSON.stringify([...s2.cols].sort()),
      `m=${m.cols.length}/s=${s2.cols.length}`,
    );
    ok(
      `drift: ${schema}.${table} CHECKs identical`,
      JSON.stringify([...m.checks].sort()) === JSON.stringify([...s2.checks].sort()),
    );
  }

  // entity-declared regular indexes must match by (table, columns)
  const idxShape = async (client, schema, table) =>
    (await indexes(client, schema, table))
      .filter((i) => !i.indexname.startsWith('UQ_support'))
      .filter((i) => !/PRIMARY KEY|UNIQUE/i.test(i.indexdef)) // constraint-backing indexes carry unrelated generated names
      .map((i) => i.indexdef.replace(/^CREATE (INDEX|UNIQUE INDEX)\s+\S+\s+ON\s+communication\.\w+\s+| USING btree/g, '').trim())
      .sort();
  for (const table of ['chat_conversations', 'chat_messages', 'support_categories', 'support_ticket_events']) {
    const mi = await idxShape(a, 'communication', table);
    const si = await idxShape(b, 'communication', table);
    ok(`drift: ${table} indexes identical`, JSON.stringify(mi) === JSON.stringify(si), JSON.stringify({ m: mi, s: si }).slice(0, 300));
  }

  await a.end();
  await b.end();
}

try {
  for (const db of [MIGRATED, BACKFILL, SYNC]) {
    execSync(
      `PGPASSWORD=${DB.password} psql -h ${DB.host} -p ${DB.port} -U ${DB.user} -d postgres -c "DROP DATABASE IF EXISTS ${db}"`,
      { stdio: 'ignore' },
    );
    execSync(
      `PGPASSWORD=${DB.password} psql -h ${DB.host} -p ${DB.port} -U ${DB.user} -d postgres -c "CREATE DATABASE ${db}"`,
      { stdio: 'ignore' },
    );
  }

  console.log('  [1/4] migration schema verification (migrated DB)');
  migrate(MIGRATED);
  let client = await connect(MIGRATED);
  await verifySupportSchema(client, 'migrated');
  await client.end();

  console.log('  [2/4] down → up reversibility');
  revert(MIGRATED);
  client = await connect(MIGRATED);
  const afterDown = (await columns(client, 'communication', 'chat_conversations')).map((c) => c.column_name);
  ok('down: ticket columns removed', !afterDown.includes('status') && !afterDown.includes('assignee_id'));
  const catsGone = await client.query(
    `SELECT count(*) n FROM information_schema.tables WHERE table_schema='communication' AND table_name IN ('support_categories','support_ticket_events')`,
  );
  ok('down: support tables removed', Number(catsGone.rows[0].n) === 0);
  await client.end();
  migrate(MIGRATED);
  client = await connect(MIGRATED);
  await verifySupportSchema(client, 're-up');
  await client.end();

  console.log('  [3/4] backfill of a legacy conversation');
  // Reproduce the REAL legacy state: every migration EXCEPT the support one,
  // then a conversation written "the old way", then the support migration.
  process.env.DB_HOST = DB.host;
  process.env.DB_PORT = String(DB.port);
  process.env.DB_USERNAME = DB.user;
  process.env.DB_PASSWORD = DB.password;
  process.env.DB_NAME = BACKFILL;
  const { createRequire } = await import('node:module');
  const cjsRequire = createRequire(import.meta.url);
  const { dataSourceOptions } = cjsRequire("../dist/src/data-source.js");
  const { DataSource } = cjsRequire('typeorm');
  const fs = cjsRequire('node:fs');
  const path = cjsRequire('node:path');
  const migDir = path.resolve('dist/src/migrations');
  const migrationClasses = fs
    .readdirSync(migDir)
    .filter((f) => f.endsWith('.js'))
    .flatMap((f) => Object.values(cjsRequire(path.join(migDir, f))))
    .filter((x) => typeof x === 'function');
  const supportName = 'SupportFoundation1792000000000';
  const pre = migrationClasses.filter((m) => m.name !== supportName);
  const dsBase = { ...dataSourceOptions, migrationsRun: false, synchronize: false };
  const ds1 = new DataSource({ ...dsBase, database: BACKFILL, migrations: pre });
  await ds1.initialize();
  await ds1.runMigrations();
  await ds1.destroy();
  const b = await connect(BACKFILL);
  // strip the support-relevant columns is impossible (not yet added) — the
  // pre-support schema IS the legacy shape; seed a real user + legacy rows.
  const staffId = crypto.randomUUID();
  await b.query(
    `INSERT INTO auth.users (user_id, email, phone_number, password_hash, salt, role, status) VALUES ($1,'legacy@e2e.invalid','+989190000001','x','y','patient','active')`,
    [staffId],
  );
  await b.query(`INSERT INTO communication.chat_conversations (type) VALUES ('support_ticket')`);
  const convId = (await b.query(`SELECT conversation_id FROM communication.chat_conversations`)).rows[0].conversation_id;
  await b.query(`INSERT INTO communication.chat_messages (conversation_id, sender_id, content) VALUES ($1,$2,'legacy')`, [convId, staffId]);
  await b.query(`INSERT INTO communication.conversation_participants (conversation_id, user_id) VALUES ($1,$2)`, [convId, staffId]);
  await b.end();
  const ds2 = new DataSource({
    ...dsBase,
    database: BACKFILL,
    migrations: migrationClasses.filter((m) => m.name === supportName),
  });
  await ds2.initialize();
  await ds2.runMigrations();
  await ds2.destroy();
  const b2 = await connect(BACKFILL);
  const backfillRow = (await b2.query(`SELECT status FROM communication.chat_conversations`)).rows[0];
  ok('backfill: legacy conversation status = OPEN', backfillRow.status === 'OPEN', backfillRow.status);
  const msgRow = (await b2.query(`SELECT visibility, author_role FROM communication.chat_messages`)).rows[0];
  ok('backfill: legacy message visibility = CUSTOMER (default)', msgRow.visibility === 'CUSTOMER');
  const partRow = (await b2.query(`SELECT role FROM communication.conversation_participants`)).rows[0];
  ok('backfill: legacy participant role = CUSTOMER (default)', partRow.role === 'CUSTOMER');
  await b2.end();

  console.log('  [4/4] synchronize-vs-migration drift check');
  await compareDrift();
} finally {
  for (const db of [MIGRATED, BACKFILL, SYNC]) {
    try {
      execSync(
        `PGPASSWORD=${DB.password} psql -h ${DB.host} -p ${DB.port} -U ${DB.user} -d postgres -c "DROP DATABASE IF EXISTS ${db}"`,
        { stdio: 'ignore' },
      );
    } catch {
      /* best effort */
    }
  }
}
console.log(failures === 0 ? 'OPS-040 E2E: ALL GREEN' : `OPS-040 E2E: ${failures} FAILURES`);
process.exit(failures === 0 ? 0 : 1);
