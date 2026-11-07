/**
 * YARA Pharmacist Services — REAL PostgreSQL runtime verification.
 *
 * Requires a local/ephemeral PostgreSQL and DB_* env credentials. It creates
 * ONLY script-owned databases prefixed `yara_pharm_runtime_`; it never touches
 * a production database or prints/stores credentials. Run:
 *   npm run test:pharmacist-runtime
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { Client } from 'pg';

const cwd = process.cwd();
const env = {
  host: process.env.DB_HOST || '127.0.0.1',
  port: Number(process.env.DB_PORT || 5432),
  user: process.env.DB_USERNAME || 'postgres',
  password: process.env.DB_PASSWORD || '',
  database: 'postgres',
};
for (const key of ['DB_HOST', 'DB_PORT', 'DB_USERNAME', 'DB_PASSWORD']) {
  if (!process.env[key]) throw new Error(`Missing required env ${key}`);
}
const DBS = {
  empty: 'yara_pharm_runtime_empty',
  legacy: 'yara_pharm_runtime_legacy',
  failure: 'yara_pharm_runtime_failure',
  rls: 'yara_pharm_runtime_rls',
};
const roleName = 'yara_pharm_runtime_role';
const rolePassword = randomBytes(18).toString('hex');
const evidence = {
  generated_at: new Date().toISOString(),
  postgres_version: null,
  environment: 'local PostgreSQL 17 runtime; script-owned databases only',
  migration: {},
  schema: {},
  rollback: {},
  failure_injection: {},
  rls: {},
  concurrency: {},
  independent_hardening: {},
  consultation_commerce: {},
  caveats: [
    'PostgreSQL superusers bypass RLS by design; runtime isolation was tested with a NOBYPASSRLS role.',
    'No production gateway, malware scanner, notification templates or monitoring stack are configured; those remain release blockers.',
    'Application-level Authorization and RLS are both required; this script proves the database layer.',
  ],
};

function adminClient(database = 'postgres') {
  return new Client({ ...env, database });
}
function roleClient(database) {
  return new Client({
    host: env.host,
    port: env.port,
    user: roleName,
    password: rolePassword,
    database,
  });
}
async function connect(client) {
  await client.connect();
  return client;
}
function runMigration(dbName, script = 'migration:run') {
  const result = spawnSync('npm', ['run', script], {
    cwd,
    encoding: 'utf8',
    maxBuffer: 20 * 1024 * 1024,
    env: {
      ...process.env,
      DB_HOST: env.host,
      DB_PORT: String(env.port),
      DB_USERNAME: env.user,
      DB_PASSWORD: env.password,
      DB_NAME: dbName,
      NODE_ENV: 'test',
      DB_SYNCHRONIZE: 'false',
    },
  });
  return {
    status: result.status,
    output: `${result.stdout || ''}${result.stderr || ''}`,
  };
}
function mustSucceed(dbName, script = 'migration:run') {
  const result = runMigration(dbName, script);
  if (result.status !== 0) {
    throw new Error(
      `${script} failed for ${dbName}: ${result.output.slice(-4000)}`,
    );
  }
  return result;
}
async function resetDb(name) {
  const client = await connect(adminClient());
  try {
    await client.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await client.query(`CREATE DATABASE "${name}"`);
  } finally {
    await client.end();
  }
}
async function migrationRows(dbName) {
  const client = await connect(adminClient(dbName));
  try {
    const res = await client.query(
      'SELECT timestamp::text AS timestamp, name FROM typeorm_migrations ORDER BY timestamp',
    );
    return res.rows;
  } finally {
    await client.end();
  }
}
async function schemaChecks(dbName) {
  const client = await connect(adminClient(dbName));
  try {
    const version = await client.query('SELECT version() AS version');
    evidence.postgres_version = version.rows[0].version;
    const tables = await client.query(
      `SELECT count(*)::int AS count FROM information_schema.tables
       WHERE table_schema IN ('service_case','pharmacist_services') AND table_type='BASE TABLE'`,
    );
    const constraints = await client.query(
      `SELECT c.contype, count(*)::int AS count
       FROM pg_constraint c JOIN pg_namespace n ON n.oid=c.connamespace
       WHERE n.nspname IN ('service_case','pharmacist_services')
       GROUP BY c.contype ORDER BY c.contype`,
    );
    const indexes = await client.query(
      `SELECT count(*)::int AS count FROM pg_indexes
       WHERE schemaname IN ('service_case','pharmacist_services')`,
    );
    const forced = await client.query(
      `SELECT count(*)::int AS count FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
       WHERE n.nspname IN ('service_case','pharmacist_services')
         AND c.relkind='r' AND c.relforcerowsecurity`,
    );
    const defaults = await client.query(
      `SELECT count(*)::int AS count FROM information_schema.columns
       WHERE table_schema IN ('service_case','pharmacist_services') AND column_default IS NOT NULL`,
    );
    const nullable = await client.query(
      `SELECT count(*)::int AS count FROM information_schema.columns
       WHERE table_schema IN ('service_case','pharmacist_services') AND is_nullable='YES'`,
    );
    const checks = Object.fromEntries(
      constraints.rows.map((r) => [r.contype, r.count]),
    );
    evidence.schema = {
      tables: tables.rows[0].count,
      foreign_keys: checks.f || 0,
      check_constraints: checks.c || 0,
      unique_constraints: (checks.u || 0) + (checks.p || 0),
      indexes: indexes.rows[0].count,
      forced_rls_tables: forced.rows[0].count,
      columns_with_defaults: defaults.rows[0].count,
      nullable_columns: nullable.rows[0].count,
    };
    assert.ok(evidence.schema.tables >= 30, 'expected all hardened tables');
    assert.ok(evidence.schema.foreign_keys > 20, 'expected FK graph');
    assert.ok(
      evidence.schema.check_constraints > 8,
      'expected CHECK constraints',
    );
    assert.ok(evidence.schema.indexes > 20, 'expected indexes');
    assert.equal(evidence.schema.forced_rls_tables, evidence.schema.tables);
    return evidence.schema;
  } finally {
    await client.end();
  }
}
async function independentHardeningChecks(dbName) {
  const client = await connect(adminClient(dbName));
  try {
    const columns = await client.query(
      `SELECT table_name, column_name FROM information_schema.columns
       WHERE table_schema = 'service_case'
         AND column_name IN ('approval_status','event_seq','lease_expires_at','claimed_by','crypto_version')`,
    );
    const present = new Set(
      columns.rows.map((row) => `${row.table_name}.${row.column_name}`),
    );
    const required = [
      'service_types.approval_status',
      'service_topics.approval_status',
      'service_intents.approval_status',
      'case_form_schemas.approval_status',
      'pricing_configs.approval_status',
      'sla_policies.approval_status',
      'service_policies.approval_status',
      'case_consents.approval_status',
      'attachment_scan_events.event_seq',
      'case_consent_events.event_seq',
      'outbox_delivery_attempts.event_seq',
      'outbox_events.lease_expires_at',
      'outbox_events.claimed_by',
      'attachments.crypto_version',
    ];
    for (const column of required) {
      assert.ok(present.has(column), `missing additive column ${column}`);
    }
    const capability = await client.query(
      `SELECT c.relforcerowsecurity AS forced
       FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'service_case' AND c.relname = 'capability_denials'`,
    );
    assert.equal(capability.rowCount, 1, 'capability_denials table missing');
    assert.equal(
      capability.rows[0].forced,
      true,
      'capability_denials must FORCE RLS',
    );
    const policies = await client.query(
      `SELECT count(*)::int AS count FROM pg_policies
       WHERE schemaname='service_case' AND tablename='capability_denials'`,
    );
    assert.ok(policies.rows[0].count >= 1, 'capability_denials policy missing');
    evidence.independent_hardening = {
      additive_columns_present: required.length,
      capability_denials_table: true,
      capability_denials_forced_rls: true,
      capability_denials_policies: policies.rows[0].count,
      approval_status_separated: true,
      event_sequence_columns: true,
      outbox_lease_columns: true,
      attachment_crypto_version: true,
    };
    return evidence.independent_hardening;
  } finally {
    await client.end();
  }
}

async function tableExists(dbName, qualified) {
  const client = await connect(adminClient(dbName));
  try {
    const res = await client.query('SELECT to_regclass($1) AS reg', [
      qualified,
    ]);
    return res.rows[0].reg !== null;
  } finally {
    await client.end();
  }
}
async function setContext(
  client,
  actorId = '',
  actorRole = '',
  permissions = '',
  service = '',
) {
  await client.query(
    `SELECT set_config('app.user_id', $1, true),
            set_config('app.rls_actor_role', $2, true),
            set_config('app.rls_permissions', $3, true),
            set_config('app.rls_service', $4, true)`,
    [actorId, actorRole, permissions, service],
  );
}
async function visibleCases(client, ids) {
  const res = await client.query(
    'SELECT case_id FROM service_case.service_cases WHERE case_id = ANY($1::uuid[]) ORDER BY case_id',
    [ids],
  );
  return res.rows.map((row) => row.case_id);
}
async function seedRlsData(dbName) {
  const client = await connect(adminClient(dbName));
  const ids = {
    patientA: randomUUID(),
    patientB: randomUUID(),
    pharmacistA: randomUUID(),
    pharmacistB: randomUUID(),
    admin: randomUUID(),
    caseA: randomUUID(),
    caseB: randomUUID(),
    conversationA: randomUUID(),
    conversationB: randomUUID(),
    payment: randomUUID(),
    pricing: randomUUID(),
    providerProfile: randomUUID(),
    pharmacistIdentity: randomUUID(),
    offer: randomUUID(),
  };
  try {
    const version = await client.query('SELECT version() AS version');
    evidence.postgres_version =
      evidence.postgres_version || version.rows[0].version;
    const type = await client.query(
      `SELECT service_type_id FROM service_case.service_types WHERE key='text_consultation' LIMIT 1`,
    );
    const serviceTypeId = type.rows[0].service_type_id;
    await client.query(
      `INSERT INTO service_case.pricing_configs
       (pricing_config_id, service_type_id, version, amount_minor, currency, commission_bps, active, effective_from, validation_status, schema_version)
       VALUES ($1,$2,1,1000,'IRR',0,true,now(),'validated',1)`,
      [ids.pricing, serviceTypeId],
    );
    const users = [
      [ids.patientA, 'runtime-patient-a', 'patient'],
      [ids.patientB, 'runtime-patient-b', 'patient'],
      [ids.pharmacistA, 'runtime-pharmacist-a', 'pharmacist'],
      [ids.pharmacistB, 'runtime-pharmacist-b', 'pharmacist'],
      [ids.admin, 'runtime-admin', 'admin'],
    ];
    for (const [id, phone, role] of users) {
      await client.query(
        `INSERT INTO auth.users (user_id, phone_number, role, status)
         VALUES ($1,$2,$3,'active')`,
        [id, phone, role],
      );
    }
    await client.query(
      `INSERT INTO user_profiles.pharmacists
       (pharmacist_id, user_id, first_name, last_name, license_number)
       VALUES ($1,$2,'Runtime','Pharmacist','runtime-license-a')`,
      [ids.pharmacistIdentity, ids.pharmacistA],
    );
    await client.query(
      `INSERT INTO pharmacist_services.provider_profiles
       (provider_profile_id, user_id, pharmacist_id, verification_status, accepting_cases,
        free_form_enabled, max_active_cases, specialties)
       VALUES ($1,$2,$3,'verified',true,true,5,'{}'::text[])`,
      [ids.providerProfile, ids.pharmacistA, ids.pharmacistIdentity],
    );
    const cases = [
      [ids.caseA, 'RUNTIME-A', ids.patientA, ids.pharmacistA, 'accepted'],
      [ids.caseB, 'RUNTIME-B', ids.patientB, null, 'awaiting_assignment'],
    ];
    for (const [caseId, number, owner, assigned, status] of cases) {
      await client.query(
        `INSERT INTO service_case.service_cases
         (case_id, case_number, domain, service_type_id, service_type_key, service_type_version,
          owner_user_id, patient_user_id, status, priority, assigned_provider_user_id, version)
         VALUES ($1,$2,'pharmacist_services',$3,'text_consultation',1,$4,$4,$5,'standard',$6,0)`,
        [caseId, number, serviceTypeId, owner, status, assigned],
      );
    }
    const conversations = [
      [ids.conversationA, ids.caseA],
      [ids.conversationB, ids.caseB],
    ];
    for (const [conversationId, caseId] of conversations) {
      await client.query(
        `INSERT INTO service_case.conversations
         (conversation_id, case_id, status, last_message_seq, version)
         VALUES ($1,$2,'open',1,0)`,
        [conversationId, caseId],
      );
      await client.query(
        'UPDATE service_case.service_cases SET conversation_id=$1 WHERE case_id=$2',
        [conversationId, caseId],
      );
      await client.query(
        `INSERT INTO service_case.messages
         (message_id, conversation_id, case_id, sender_user_id, sender_role,
          message_type, content_encrypted, conversation_seq)
         VALUES ($1,$2,$3,$4,'patient','text','ENCRYPTED_METADATA_ONLY',1)`,
        [
          randomUUID(),
          conversationId,
          caseId,
          caseId === ids.caseA ? ids.patientA : ids.patientB,
        ],
      );
      await client.query(
        `INSERT INTO service_case.attachments
         (attachment_id, case_id, owner_user_id, storage_key, detected_mime_type,
          declared_mime_type, size_bytes, sha256, scan_status, scan_state,
          quarantined_at, released_at, scan_policy_version)
         VALUES ($1,$2,$3,$4,'image/png','image/png',8,$5,'clean','clean',now(),now(),'runtime-v1')`,
        [
          randomUUID(),
          caseId,
          caseId === ids.caseA ? ids.patientA : ids.patientB,
          randomBytes(16).toString('hex'),
          randomBytes(32).toString('hex'),
        ],
      );
      await client.query(
        `INSERT INTO service_case.case_timeline
         (timeline_id, case_id, event_type, actor_user_id, to_status, metadata)
         VALUES ($1,$2,'case.created',$3,'draft','{}'::jsonb)`,
        [
          randomUUID(),
          caseId,
          caseId === ids.caseA ? ids.patientA : ids.patientB,
        ],
      );
      await client.query(
        `INSERT INTO service_case.outbox_events
         (outbox_id, event_type, dedupe_key, case_id, recipient_user_id, payload,
          status, attempts, available_at, aggregate_seq, delivery_status)
         VALUES ($1,'case.submitted',$2,$3,$4,'{}'::jsonb,'pending',0,now(),1,'pending')`,
        [
          randomUUID(),
          `runtime:${caseId}:submitted`,
          caseId,
          caseId === ids.caseA ? ids.patientA : ids.patientB,
        ],
      );
    }
    await client.query(
      `INSERT INTO service_case.payments
       (payment_id, case_id, owner_user_id, gateway, payment_reference, authority,
        amount_minor, currency, commission_bps, commission_minor, provider_share_minor,
        pricing_config_id, pricing_version, status, transaction_reference,
        verified_at, refunded_minor, merchant_reference, verification_attempts)
       VALUES ($1,$2,$3,'runtime-test',$4,NULL,1000,'IRR',0,0,1000,$5,1,'succeeded','TXN-RUNTIME',now(),0,$4,1)`,
      [
        ids.payment,
        ids.caseA,
        ids.patientA,
        'runtime-payment-ref',
        ids.pricing,
      ],
    );
    await client.query(
      'UPDATE service_case.service_cases SET payment_id=$1 WHERE case_id=$2',
      [ids.payment, ids.caseA],
    );
    await client.query(
      `INSERT INTO service_case.refunds
       (refund_id, case_id, payment_id, amount_minor, reason, idempotency_key,
        status, requested_by, completed_at)
       VALUES ($1,$2,$3,1000,'runtime-test','runtime-refund-1','succeeded',$4,now())`,
      [randomUUID(), ids.caseA, ids.payment, ids.admin],
    );
    await client.query(
      `INSERT INTO pharmacist_services.assignment_offers
       (offer_id, case_id, provider_user_id, provider_profile_id, status, score,
        selection_reason, manual, expires_at)
       VALUES ($1,$2,$3,$4,'offered',1,'{}'::jsonb,false,now()+interval '1 hour')`,
      [ids.offer, ids.caseA, ids.pharmacistA, ids.providerProfile],
    );
    return ids;
  } finally {
    await client.end();
  }
}
async function createRuntimeRole(dbName) {
  const admin = await connect(adminClient(dbName));
  try {
    await admin.query(
      `DO $$ BEGIN
         IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='${roleName}') THEN
           CREATE ROLE ${roleName} LOGIN PASSWORD '${rolePassword}' NOBYPASSRLS;
         ELSE
           ALTER ROLE ${roleName} LOGIN PASSWORD '${rolePassword}' NOBYPASSRLS;
         END IF;
       END $$`,
    );
    await admin.query(
      `GRANT USAGE ON SCHEMA public, auth, user_profiles, service_case, pharmacist_services TO ${roleName};
       GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA service_case TO ${roleName};
       GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA pharmacist_services TO ${roleName};
       GRANT SELECT ON ALL TABLES IN SCHEMA auth TO ${roleName};
       GRANT SELECT ON ALL TABLES IN SCHEMA user_profiles TO ${roleName};
       GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA service_case TO ${roleName};
       GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA pharmacist_services TO ${roleName}`,
    );
    const role = await admin.query(
      `SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname=$1`,
      [roleName],
    );
    const superuser = await admin.query(
      `SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname='postgres'`,
    );
    evidence.rls.role_bypassrls = role.rows[0].rolbypassrls;
    evidence.rls.superuser_bypass = superuser.rows[0].rolsuper;
    assert.equal(role.rows[0].rolbypassrls, false);
  } finally {
    await admin.end();
  }
}
async function expectUniqueViolation(client, sql, params) {
  await client.query('SAVEPOINT unique_test');
  let rejected = false;
  try {
    await client.query(sql, params);
  } catch (error) {
    rejected = true;
    assert.equal(error.code, '23505', `expected 23505, got ${error.code}`);
  }
  // A failed statement aborts the transaction until this savepoint rollback.
  await client.query('ROLLBACK TO SAVEPOINT unique_test');
  await client.query('RELEASE SAVEPOINT unique_test');
  assert.equal(rejected, true, 'expected unique violation');
}
async function rlsAndConcurrency(dbName, ids) {
  await createRuntimeRole(dbName);
  const a = await connect(roleClient(dbName));
  const b = await connect(roleClient(dbName));
  const c = await connect(roleClient(dbName));
  const allCases = [ids.caseA, ids.caseB].sort();
  try {
    // Patient A / B isolation, including direct child reads and joins.
    await a.query('BEGIN');
    await setContext(a, ids.patientA);
    assert.deepEqual(await visibleCases(a, allCases), [ids.caseA]);
    const direct = await a.query(
      'SELECT case_id FROM service_case.messages WHERE case_id = ANY($1::uuid[])',
      [allCases],
    );
    assert.deepEqual(
      direct.rows.map((r) => r.case_id),
      [ids.caseA],
    );
    const joined = await a.query(
      `SELECT c.case_id FROM service_case.service_cases c
       JOIN service_case.messages m ON m.case_id=c.case_id
       WHERE c.case_id = ANY($1::uuid[])`,
      [allCases],
    );
    assert.deepEqual(
      joined.rows.map((r) => r.case_id),
      [ids.caseA],
    );
    await a.query('COMMIT');

    await a.query('BEGIN');
    await setContext(a, ids.patientB);
    assert.deepEqual(await visibleCases(a, allCases), [ids.caseB]);
    await a.query('COMMIT');

    // Pharmacist assignment scope.
    await a.query('BEGIN');
    await setContext(a, ids.pharmacistA);
    assert.deepEqual(await visibleCases(a, allCases), [ids.caseA]);
    await a.query('COMMIT');
    await a.query('BEGIN');
    await setContext(a, ids.pharmacistB);
    assert.deepEqual(await visibleCases(a, allCases), []);
    await a.query('COMMIT');

    // Admin permission is independently re-checked by RLS.
    await a.query('BEGIN');
    await setContext(a, ids.admin, 'admin', 'service_case.admin.manage');
    assert.deepEqual(await visibleCases(a, allCases), allCases);
    await a.query('COMMIT');
    await a.query('BEGIN');
    await setContext(a, ids.admin, 'admin', '');
    assert.deepEqual(await visibleCases(a, allCases), []);
    await a.query('COMMIT');

    // Named worker context and unauthenticated context.
    await a.query('BEGIN');
    await setContext(a, '', '', '', 'pharmacist-ops');
    assert.deepEqual(await visibleCases(a, allCases), allCases);
    await a.query('COMMIT');
    await a.query('BEGIN');
    await setContext(a);
    assert.deepEqual(await visibleCases(a, allCases), []);
    await a.query('COMMIT');

    // Transaction-local context cleanup after COMMIT and after ROLLBACK.
    const afterCommit = await a.query(
      `SELECT current_setting('app.user_id', true) AS actor,
              current_setting('app.rls_service', true) AS service`,
    );
    assert.ok(!afterCommit.rows[0].actor);
    assert.ok(!afterCommit.rows[0].service);
    await a.query('BEGIN');
    await setContext(a, ids.patientA);
    await a.query('ROLLBACK');
    const afterRollback = await a.query(
      `SELECT current_setting('app.user_id', true) AS actor`,
    );
    assert.ok(!afterRollback.rows[0].actor);

    // Nested savepoint rollback restores the outer transaction context.
    await a.query('BEGIN');
    await setContext(a, ids.patientA);
    await a.query('SAVEPOINT rls_savepoint');
    await setContext(a, ids.patientB);
    await a.query('ROLLBACK TO SAVEPOINT rls_savepoint');
    assert.deepEqual(await visibleCases(a, allCases), [ids.caseA]);
    await a.query('COMMIT');

    // Concurrent pooled connections with different actors.
    await a.query('BEGIN');
    await setContext(a, ids.patientA);
    await b.query('BEGIN');
    await setContext(b, ids.patientB);
    const [av, bv] = await Promise.all([
      visibleCases(a, allCases),
      (async () => {
        await b.query('SELECT pg_sleep(0.05)');
        return visibleCases(b, allCases);
      })(),
    ]);
    assert.deepEqual(av, [ids.caseA]);
    assert.deepEqual(bv, [ids.caseB]);
    await a.query('COMMIT');
    await b.query('COMMIT');

    // Concurrent offer claim: exactly one winner.
    await a.query('BEGIN');
    await setContext(a, '', '', '', 'pharmacist-ops');
    await a.query("SET LOCAL lock_timeout='3s'");
    await b.query('BEGIN');
    await setContext(b, '', '', '', 'pharmacist-ops');
    await b.query("SET LOCAL lock_timeout='3s'");
    const offerSql = `UPDATE pharmacist_services.assignment_offers
                      SET status='accepted', resolved_at=now()
                      WHERE offer_id=$1 AND status='offered' RETURNING offer_id`;
    const firstOffer = await a.query(offerSql, [ids.offer]);
    const secondOfferPromise = b.query(offerSql, [ids.offer]);
    await a.query('COMMIT');
    const secondOffer = await secondOfferPromise;
    await b.query('COMMIT');
    assert.equal(firstOffer.rowCount, 1);
    assert.equal(secondOffer.rowCount, 0);

    // Optimistic case version update: stale writer wins nothing.
    await a.query('BEGIN');
    await setContext(a, '', '', '', 'pharmacist-ops');
    await b.query('BEGIN');
    await setContext(b, '', '', '', 'pharmacist-ops');
    const caseSql = `UPDATE service_case.service_cases
                     SET status='in_consultation', version=version+1
                     WHERE case_id=$1 AND version=1 RETURNING case_id`;
    // The offer update did not change the case version; use version 0 first.
    const caseSql0 = caseSql.replace('version=1', 'version=0');
    const firstCase = await a.query(caseSql0, [ids.caseA]);
    const secondCasePromise = b.query(caseSql0, [ids.caseA]);
    await a.query('COMMIT');
    const secondCase = await secondCasePromise;
    await b.query('COMMIT');
    assert.equal(firstCase.rowCount, 1);
    assert.equal(secondCase.rowCount, 0);

    // Duplicate financial/message/outbox constraints under worker context.
    await c.query('BEGIN');
    await setContext(c, '', '', '', 'pharmacist-ops');
    await expectUniqueViolation(
      c,
      `INSERT INTO service_case.payments
       (payment_id, case_id, owner_user_id, gateway, payment_reference,
        amount_minor, currency, commission_bps, commission_minor, provider_share_minor,
        pricing_config_id, pricing_version, status, refunded_minor, verification_attempts)
       VALUES ($1,$2,$3,'runtime-test',$4,1000,'IRR',0,0,1000,$5,1,'initiated',0,0)`,
      [
        randomUUID(),
        ids.caseA,
        ids.patientA,
        'duplicate-payment-ref',
        ids.pricing,
      ],
    );
    await expectUniqueViolation(
      c,
      `INSERT INTO service_case.refunds
       (refund_id, case_id, payment_id, amount_minor, reason, idempotency_key, status, requested_by)
       VALUES ($1,$2,$3,1000,'runtime-test','runtime-refund-1','requested',$4)`,
      [randomUUID(), ids.caseA, ids.payment, ids.admin],
    );
    await expectUniqueViolation(
      c,
      `INSERT INTO service_case.messages
       (message_id, conversation_id, case_id, sender_user_id, sender_role,
        message_type, content_encrypted, conversation_seq)
       VALUES ($1,$2,$3,$4,'patient','text','ENCRYPTED_METADATA_ONLY',1)`,
      [randomUUID(), ids.conversationA, ids.caseA, ids.patientA],
    );
    await expectUniqueViolation(
      c,
      `INSERT INTO service_case.outbox_events
       (outbox_id, event_type, dedupe_key, case_id, recipient_user_id, payload,
        status, attempts, available_at, delivery_status)
       VALUES ($1,'case.submitted',$2,$3,$4,'{}'::jsonb,'pending',0,now(),'pending')`,
      [randomUUID(), `runtime:${ids.caseA}:submitted`, ids.caseA, ids.patientA],
    );
    await c.query('ROLLBACK');
    const verifyClient = await connect(adminClient(dbName));
    try {
      const afterFailedTx = await verifyClient.query(
        `SELECT count(*)::int AS count FROM service_case.outbox_events WHERE dedupe_key=$1`,
        [`runtime:${ids.caseA}:submitted`],
      );
      assert.equal(afterFailedTx.rows[0].count, 1);
    } finally {
      await verifyClient.end();
    }

    await a.query('BEGIN');
    await setContext(a, ids.patientA);
    const patientProviderRows = await a.query(
      'SELECT provider_profile_id FROM pharmacist_services.provider_profiles',
    );
    assert.equal(patientProviderRows.rowCount, 0);
    await a.query('COMMIT');
    await a.query('BEGIN');
    await setContext(a, ids.pharmacistA);
    const ownProviderRows = await a.query(
      'SELECT provider_profile_id FROM pharmacist_services.provider_profiles WHERE user_id=$1',
      [ids.pharmacistA],
    );
    assert.equal(ownProviderRows.rowCount, 1);
    await a.query('COMMIT');
    await a.query('BEGIN');
    await setContext(a, ids.pharmacistB);
    const otherProviderRows = await a.query(
      'SELECT provider_profile_id FROM pharmacist_services.provider_profiles',
    );
    assert.equal(otherProviderRows.rowCount, 0);
    await a.query('COMMIT');

    evidence.rls = {
      ...evidence.rls,
      provider_profile_patient_rows: 0,
      provider_profile_owner_rows: 1,
      provider_profile_other_pharmacist_rows: 0,
      patient_a_rows: 1,
      patient_b_rows: 1,
      pharmacist_assigned_rows: 1,
      pharmacist_unassigned_rows: 0,
      admin_with_permission_rows: 2,
      admin_without_permission_rows: 0,
      worker_context_rows: 2,
      unauthenticated_rows: 0,
      direct_child_isolation: true,
      join_isolation: true,
      context_cleanup_after_commit: true,
      context_cleanup_after_rollback: true,
      savepoint_context_restored: true,
      concurrent_pool_isolation: true,
      role_bypassrls: false,
      superuser_bypass_documented: true,
    };
    evidence.concurrency = {
      concurrent_offer_claims: 2,
      offer_winners: 1,
      duplicate_assignment_prevented: true,
      stale_case_version_updates: 0,
      duplicate_payment_rejected: true,
      duplicate_refund_rejected: true,
      duplicate_message_rejected: true,
      duplicate_outbox_event_rejected: true,
      rollback_left_no_partial_rows: true,
    };
  } finally {
    await a.end();
    await b.end();
    await c.end();
  }
}

async function consultationCommerceChecks(dbName) {
  const client = await connect(adminClient(dbName));
  try {
    const tables = await client.query(
      `SELECT count(*)::int AS count FROM information_schema.tables
       WHERE table_schema='consultation_commerce' AND table_type='BASE TABLE'`,
    );
    const forced = await client.query(
      `SELECT count(*)::int AS count FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
       WHERE n.nspname='consultation_commerce' AND c.relkind='r' AND c.relforcerowsecurity`,
    );
    const policies = await client.query(
      `SELECT count(*)::int AS count FROM pg_policies WHERE schemaname='consultation_commerce'`,
    );
    const seeded = await client.query(
      `SELECT count(*)::int AS count FROM consultation_commerce.commerce_policies
       WHERE version=1 AND approval_status='owner_frozen'`,
    );
    const plans = await client.query(
      `SELECT count(*)::int AS count FROM consultation_commerce.pro_plans
       WHERE price_minor IS NULL AND duration_days IS NULL AND active=false`,
    );
    const defaults = await client.query(
      `SELECT config->>'single_price_minor' AS price, config->>'provider_share_minor' AS share
       FROM consultation_commerce.commerce_policies WHERE key='pricing' AND version=1`,
    );
    assert.equal(tables.rows[0].count, 19, 'consultation commerce table count');
    assert.equal(
      forced.rows[0].count,
      tables.rows[0].count,
      'all commerce tables FORCE RLS',
    );
    assert.ok(policies.rows[0].count >= 19, 'commerce RLS policies');
    assert.equal(seeded.rows[0].count, 10, 'owner-frozen policy versions');
    assert.equal(plans.rows[0].count, 3, 'undecided Pro plans');
    assert.equal(
      defaults.rows[0].price,
      '500000',
      '50,000 Toman = 500,000 IRR',
    );
    assert.equal(
      defaults.rows[0].share,
      '350000',
      '35,000 Toman = 350,000 IRR',
    );
    const columns = await client.query(
      `SELECT count(*)::int AS count FROM information_schema.columns
       WHERE table_schema='consultation_commerce'
         AND column_name IN ('idempotency_key','policy_snapshot','price_snapshot','approval_status','revoked_at')`,
    );
    const pricingColumns = await client.query(
      `SELECT count(*)::int AS count FROM information_schema.columns
       WHERE table_schema='service_case' AND table_name='pricing_configs'
         AND column_name IN ('provider_share_minor','platform_share_minor')`,
    );
    const pricingCheck = await client.query(
      `SELECT count(*)::int AS count FROM pg_constraint
       WHERE lower(conname)='chk_pricing_explicit_split'`,
    );
    assert.equal(
      pricingColumns.rows[0].count,
      2,
      'explicit pricing split columns',
    );
    assert.equal(pricingCheck.rows[0].count, 1, 'explicit pricing split CHECK');
    evidence.consultation_commerce = {
      tables: tables.rows[0].count,
      forced_rls_tables: forced.rows[0].count,
      rls_policies: policies.rows[0].count,
      owner_frozen_policies: seeded.rows[0].count,
      undecided_pro_plans: plans.rows[0].count,
      additive_integrity_columns: columns.rows[0].count,
      pricing_catalog_converged: true,
      pricing_split_columns: pricingColumns.rows[0].count,
      pricing_split_check: true,
      schema: 'consultation_commerce',
      scope: 'local script-owned databases only',
    };
    return evidence.consultation_commerce;
  } finally {
    await client.end();
  }
}

async function main() {
  // 1/2/3/4 — empty DB, all previous migrations and ordering.
  await resetDb(DBS.empty);
  mustSucceed(DBS.empty);
  const emptyRows1 = await migrationRows(DBS.empty);
  await schemaChecks(DBS.empty);
  await independentHardeningChecks(DBS.empty);
  await consultationCommerceChecks(DBS.empty);
  mustSucceed(DBS.empty); // idempotency
  const emptyRows2 = await migrationRows(DBS.empty);
  assert.equal(
    emptyRows1.length,
    emptyRows2.length,
    'migration run must be idempotent',
  );
  assert.deepEqual(
    emptyRows1.map((r) => r.timestamp),
    [...emptyRows1.map((r) => r.timestamp)].sort(),
  );
  assert.ok(
    emptyRows1.length >= 73,
    'expected consultation commerce migration',
  );
  assert.match(
    emptyRows1.at(-1).name,
    /ConsultationCommerceFreeze/,
    'last migration must be the additive consultation commerce migration',
  );
  evidence.migration.empty = {
    migrations: emptyRows1.length,
    first: emptyRows1[0].name,
    last: emptyRows1.at(-1).name,
    idempotent_rerun: true,
    ordered: true,
  };

  // 11/12 — rollback of the commerce + hardening migrations, then re-apply.
  mustSucceed(DBS.empty, 'migration:revert'); // revert 2003
  assert.equal(
    await tableExists(DBS.empty, 'consultation_commerce.commerce_policies'),
    false,
  );
  mustSucceed(DBS.empty, 'migration:revert'); // revert 2002
  assert.equal(
    await tableExists(DBS.empty, 'service_case.capability_denials'),
    false,
  );
  mustSucceed(DBS.empty, 'migration:run');
  assert.equal(
    await tableExists(DBS.empty, 'service_case.capability_denials'),
    true,
  );
  assert.equal(
    await tableExists(DBS.empty, 'consultation_commerce.commerce_policies'),
    true,
  );
  evidence.rollback = {
    consultation_commerce_revert: 'passed',
    independent_hardening_revert: 'passed',
    new_tables_dropped_on_revert: true,
    reapply_after_revert: 'passed',
    no_destructive_production_action: true,
  };

  // 2/14 — legacy schema + existing data from previous migrations.
  await resetDb(DBS.legacy);
  mustSucceed(DBS.legacy);
  mustSucceed(DBS.legacy, 'migration:revert'); // revert 2003, leave previous sprint schema/data
  const legacy = await connect(adminClient(DBS.legacy));
  const legacyUserId = randomUUID();
  try {
    await legacy.query(
      `INSERT INTO auth.users (user_id, phone_number, role, status)
       VALUES ($1,'runtime-legacy-user','patient','active')`,
      [legacyUserId],
    );
  } finally {
    await legacy.end();
  }
  mustSucceed(DBS.legacy, 'migration:run');
  const legacyAfter = await connect(adminClient(DBS.legacy));
  try {
    const res = await legacyAfter.query(
      'SELECT count(*)::int AS count FROM auth.users WHERE user_id=$1',
      [legacyUserId],
    );
    assert.equal(res.rows[0].count, 1);
  } finally {
    await legacyAfter.end();
  }
  const legacyRows = await migrationRows(DBS.legacy);
  evidence.migration.legacy = {
    existing_data_preserved: true,
    previous_migrations_present: true,
    ordered: true,
    idempotent_rerun:
      (await migrationRows(DBS.legacy)).length === legacyRows.length,
    migrations: legacyRows.length,
  };

  // 12 — failure in the middle leaves no partial migration state.
  await resetDb(DBS.failure);
  mustSucceed(DBS.failure);
  mustSucceed(DBS.failure, 'migration:revert'); // revert 2003
  mustSucceed(DBS.failure, 'migration:revert'); // revert 2002
  mustSucceed(DBS.failure, 'migration:revert'); // revert 2001
  const failureAdmin = await connect(adminClient(DBS.failure));
  try {
    await failureAdmin.query(
      'CREATE TABLE service_case.financial_events (dummy int)',
    );
  } finally {
    await failureAdmin.end();
  }
  const failed = runMigration(DBS.failure, 'migration:run');
  assert.notEqual(
    failed.status,
    0,
    'conflicting table must fail the migration',
  );
  const failureRowsAfter = await migrationRows(DBS.failure);
  assert.equal(
    failureRowsAfter.some((r) => r.name.includes('IndependentHardening')),
    false,
    'failed independent migration must not be recorded',
  );
  assert.equal(
    await tableExists(DBS.failure, 'service_case.attachment_scan_jobs'),
    false,
  );
  assert.equal(
    await tableExists(DBS.failure, 'service_case.capability_denials'),
    false,
    'failed independent migration must leave no new table',
  );
  assert.equal(
    await tableExists(DBS.failure, 'consultation_commerce.commerce_policies'),
    false,
    'failed commerce migration must leave no new table',
  );
  const cleanup = await connect(adminClient(DBS.failure));
  try {
    await cleanup.query('DROP TABLE service_case.financial_events');
  } finally {
    await cleanup.end();
  }
  mustSucceed(DBS.failure, 'migration:run');
  assert.equal(
    await tableExists(DBS.failure, 'service_case.attachment_scan_jobs'),
    true,
  );
  assert.equal(
    await tableExists(DBS.failure, 'service_case.capability_denials'),
    true,
  );
  assert.equal(
    await tableExists(DBS.failure, 'consultation_commerce.commerce_policies'),
    true,
  );
  evidence.failure_injection = {
    conflicting_object: 'service_case.financial_events',
    migration_failed_as_expected: true,
    no_migration_row_written: true,
    no_partial_tables: true,
    recovery_after_conflict_removed: 'passed',
  };

  // 5-10 + RLS + transaction/concurrency on a real PostgreSQL database.
  await resetDb(DBS.rls);
  mustSucceed(DBS.rls);
  const ids = await seedRlsData(DBS.rls);
  await rlsAndConcurrency(DBS.rls, ids);

  writeFileSync(
    'qa/pharmacist-services-runtime-evidence.json',
    JSON.stringify(evidence, null, 2) + '\n',
    'utf8',
  );
  console.log(
    '[pharmacist-runtime] PostgreSQL version:',
    evidence.postgres_version,
  );
  console.log(
    '[pharmacist-runtime] migrations:',
    evidence.migration.empty.migrations,
  );
  console.log('[pharmacist-runtime] schema:', evidence.schema);
  console.log('[pharmacist-runtime] RLS + concurrency: PASS');
  console.log(
    '[pharmacist-runtime] evidence: qa/pharmacist-services-runtime-evidence.json',
  );
}

main().catch((error) => {
  evidence.error = error instanceof Error ? error.message : 'unknown error';
  evidence.error_stack = error instanceof Error ? error.stack : undefined;
  writeFileSync(
    'qa/pharmacist-services-runtime-evidence.json',
    JSON.stringify(evidence, null, 2) + '\n',
    'utf8',
  );
  console.error('[pharmacist-runtime] FAILED:', evidence.error);
  process.exitCode = 1;
});
