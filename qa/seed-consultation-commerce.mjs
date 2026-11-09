/**
 * YARA_BACKEND — REAL PostgreSQL seed for Consultation Commerce QA.
 *
 * Creates / migrates / seeds a LOCAL, script-owned database only:
 *   yara_consultation_qa          — 18 honest scenario accounts
 *   yara_consultation_qa_invalid  — optional, deliberately contract-violating S18
 *
 * This is NOT the APP in-memory fixture. It writes real rows into the real
 * schemas created by migrations 1799900002000..2003, with real auth users,
 * real RLS policies and a NOBYPASSRLS verification role.
 *
 * It NEVER:
 *   - touches Staging / Production;
 *   - invents a Pro price, duration, legal text, SLA number, PSP, scanner,
 *     monitoring stack or notification template;
 *   - simulates a payment, a clean attachment, a viewer grant or a refund;
 *   - fabricates audit, workflow, notification or outbox events;
 *   - prints or stores a password, token, secret or PHI.
 *
 * Usage (from YARA_BACKEND):
 *   npm run seed:consultation-commerce -- --bootstrap --reset
 *   npm run qa:consultation-db:verify
 *   npm run seed:consultation-commerce -- --list
 *   npm run seed:consultation-commerce -- --invalid-db --bootstrap --reset --i-understand-contract-violation
 *
 * Connection overrides: QA_DB_HOST, QA_DB_PORT, QA_DB_USERNAME,
 * QA_DB_PASSWORD, QA_DB_NAME, QA_PASSWORD, MEDICAL_DATA_KEY.
 */

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createCipheriv, createHash, randomBytes } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import pg from 'pg';

import { assertNotProduction, hashPassword, loadDotEnv, REPO_ROOT } from './lib.mjs';
import * as S from './consultation-commerce-db-state.mjs';
import { assertSafeConfig as assertSafeDbConfig, verifyDatabase } from './consultation-commerce-db-verify.mjs';

const { Client } = pg;
const OUT_DIR = path.join(REPO_ROOT, 'qa', 'out');
const MANIFEST_HONEST = path.join(OUT_DIR, 'consultation-commerce-db-seed.json');
const MANIFEST_INVALID = path.join(OUT_DIR, 'consultation-commerce-db-seed.invalid.json');
const ENV_FILE = path.join(OUT_DIR, 'consultation-commerce-db.env');

function getConfig(overrides = {}) {
  const dot = loadDotEnv();
  return {
    host: overrides.host ?? process.env.QA_DB_HOST ?? dot.DB_HOST ?? '127.0.0.1',
    port: Number(overrides.port ?? process.env.QA_DB_PORT ?? dot.DB_PORT ?? 5432),
    user: overrides.user ?? process.env.QA_DB_USERNAME ?? dot.DB_USERNAME ?? 'postgres',
    password: overrides.password ?? process.env.QA_DB_PASSWORD ?? dot.DB_PASSWORD ?? '',
    dbName: overrides.dbName ?? process.env.QA_DB_NAME ?? S.DEFAULT_DB_NAME,
    medicalDataKey: process.env.MEDICAL_DATA_KEY ?? dot.MEDICAL_DATA_KEY ?? null,
    qaPassword: process.env[S.QA_PASSWORD_ENV] ?? S.QA_PASSWORD_FALLBACK,
    invalidDb: Boolean(overrides.invalidDb),
  };
}

function encryptQaText(cfg, value) {
  if (!cfg.medicalDataKey) {
    throw new Error('MEDICAL_DATA_KEY_REQUIRED_FOR_QA_TEXT_ENCRYPTION');
  }
  const key = Buffer.from(cfg.medicalDataKey, 'hex');
  if (key.length !== 32) {
    throw new Error('MEDICAL_DATA_KEY_MUST_BE_32_BYTES');
  }
  const iv = randomBytes(16);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, encrypted]).toString('base64');
}

function parseArgs() {
  const args = process.argv.slice(2);
  const opts = {
    bootstrap: false,
    reset: false,
    migrate: true,
    verify: true,
    verifyOnly: false,
    cleanup: false,
    cleanupAll: false,
    yes: false,
    list: false,
    help: false,
    invalidDb: false,
    iUnderstand: false,
    overrides: {},
  };
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    switch (arg) {
      case '--bootstrap': opts.bootstrap = true; break;
      case '--reset': opts.reset = true; break;
      case '--no-migrate': opts.migrate = false; break;
      case '--no-verify': opts.verify = false; break;
      case '--verify-only': opts.verifyOnly = true; break;
      case '--cleanup': opts.cleanup = true; break;
      case '--cleanup-all': opts.cleanupAll = true; break;
      case '--yes': opts.yes = true; break;
      case '--list': opts.list = true; break;
      case '--help':
      case '-h': opts.help = true; break;
      case '--invalid-db': opts.invalidDb = true; break;
      case '--i-understand-contract-violation': opts.iUnderstand = true; break;
      case '--db-name': opts.overrides.dbName = args[++i]; break;
      case '--host': opts.overrides.host = args[++i]; break;
      case '--port': opts.overrides.port = Number(args[++i]); break;
      case '--user': opts.overrides.user = args[++i]; break;
      case '--password': opts.overrides.password = args[++i]; break;
      default: throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return opts;
}

function usage() {
  console.log(`YARA Consultation Commerce — real PostgreSQL QA seed

Commands:
  npm run seed:consultation-commerce -- --bootstrap --reset
  npm run seed:consultation-commerce -- --verify-only
  npm run seed:consultation-commerce -- --list
  npm run seed:consultation-commerce -- --cleanup --yes
  npm run seed:consultation-commerce -- --cleanup-all --yes
  npm run seed:consultation-commerce -- --invalid-db --bootstrap --reset --i-understand-contract-violation

Safety:
  * Only loopback hosts and DB names matching ^yara_consultation_qa are accepted.
  * NODE_ENV=production / prod is refused.
  * No Staging / Production migration, no Commit / Push, no Deploy.
  * Passwords / tokens / secrets are never printed or written.

Overrides:
  QA_DB_HOST, QA_DB_PORT, QA_DB_USERNAME, QA_DB_PASSWORD, QA_DB_NAME,
  QA_PASSWORD, MEDICAL_DATA_KEY
  --host, --port, --user, --password, --db-name
`);
}

function adminClient(cfg, database = 'postgres') {
  return new Client({
    host: cfg.host,
    port: cfg.port,
    user: cfg.user,
    password: cfg.password,
    database,
    ssl: false,
    connectionTimeoutMillis: 10_000,
  });
}

function targetClient(cfg) {
  return adminClient(cfg, cfg.dbName);
}

async function connect(client) {
  await client.connect();
  return client;
}

async function createDatabase(cfg, { drop }) {
  const client = await connect(adminClient(cfg, 'postgres'));
  try {
    if (drop) {
      await client.query(`DROP DATABASE IF EXISTS "${cfg.dbName}" WITH (FORCE)`);
    }
    const exists = await client.query('SELECT 1 FROM pg_database WHERE datname=$1', [cfg.dbName]);
    if (!exists.rowCount) {
      await client.query(`CREATE DATABASE "${cfg.dbName}"`);
    }
  } finally {
    await client.end();
  }
}

async function dropDatabase(cfg, dbName = cfg.dbName) {
  const client = await connect(adminClient(cfg, 'postgres'));
  try {
    await client.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
  } finally {
    await client.end();
  }
}

function runMigrations(cfg) {
  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const result = spawnSync(npmCmd, ['run', 'migration:run'], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    maxBuffer: 20 * 1024 * 1024,
    shell: process.platform === 'win32',
    env: {
      ...process.env,
      DB_HOST: cfg.host,
      DB_PORT: String(cfg.port),
      DB_USERNAME: cfg.user,
      DB_PASSWORD: cfg.password,
      DB_NAME: cfg.dbName,
      DB_SSL: 'false',
      DB_SYNCHRONIZE: 'false',
      NODE_ENV: 'test',
    },
  });
  if (result.status !== 0) {
    const output = `${result.stdout || ''}${result.stderr || ''}`;
    throw new Error(`migration:run failed (exit ${result.status}): ${output.slice(-4000)}`);
  }
  console.log('[seed] migrations applied (76 expected)');
}

async function resetBusinessTables(client) {
  const { rows } = await client.query(`
    SELECT table_schema, table_name
      FROM information_schema.tables
     WHERE table_type = 'BASE TABLE'
       AND (
         (table_schema = 'service_case' AND table_name <> 'service_types')
         OR (table_schema = 'consultation_commerce'
             AND table_name NOT IN ('commerce_policies', 'pro_plans'))
         OR (table_schema = 'consultation_lifecycle'
             AND table_name <> 'lifecycle_policies')
         OR table_schema = 'pharmacist_services'
         OR (table_schema = 'auth' AND table_name = 'users')
         OR (table_schema = 'user_profiles'
             AND table_name IN ('patients', 'pharmacists'))
       )
     ORDER BY table_schema, table_name
  `);
  if (!rows.length) return;
  const list = rows
    .map((row) => `"${row.table_schema}"."${row.table_name}"`)
    .join(', ');
  await client.query(`TRUNCATE TABLE ${list} CASCADE`);
  console.log(`[seed] reset ${rows.length} QA-owned tables`);
}

async function ensureRlsRole(client) {
  await client.query(`
    DO $$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${S.RLS_ROLE}') THEN
        CREATE ROLE "${S.RLS_ROLE}" NOLOGIN NOBYPASSRLS;
      ELSE
        ALTER ROLE "${S.RLS_ROLE}" NOLOGIN NOBYPASSRLS;
      END IF;
    END $$;
  `);
  await client.query(`
    GRANT USAGE ON SCHEMA auth, user_profiles, service_case,
      pharmacist_services, consultation_commerce, consultation_lifecycle, public
      TO "${S.RLS_ROLE}";
    GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA
      auth, user_profiles, service_case, pharmacist_services,
      consultation_commerce, consultation_lifecycle
      TO "${S.RLS_ROLE}";
    GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO "${S.RLS_ROLE}";
  `);
}

async function ensurePermissions(client) {
  const codes = [
    ['consultation.commerce.manage', 'QA grant for consultation commerce admin namespace'],
    ['consultation.finance.manage', 'QA grant declared by the frozen commerce constants'],
  ];
  for (const [code, description] of codes) {
    await client.query(
      `INSERT INTO auth.permissions (code, description)
       VALUES ($1, $2)
       ON CONFLICT (code) DO NOTHING`,
      [code, description],
    );
    await client.query(
      `INSERT INTO auth.role_permissions (role, permission_id)
       SELECT r.role, p.permission_id
         FROM (VALUES ('admin'), ('super_admin')) AS r(role)
         CROSS JOIN auth.permissions p
        WHERE p.code = $1
       ON CONFLICT (role, permission_id) DO NOTHING`,
      [code],
    );
  }
}

async function ensureUsers(client, cfg, users = S.ALL_USERS) {
  const { salt, password_hash: passwordHash } = await hashPassword(cfg.qaPassword);
  for (const user of users) {
    await client.query(
      `INSERT INTO auth.users
         (user_id, email, phone_number, password_hash, salt, role, status,
          onboarding_completed, terms_accepted_at, terms_version,
          preferred_language, timezone, must_change_password,
          invited_by, first_name, last_name, failed_login_count,
          password_changed_at)
       VALUES ($1,$2,$3,$4,$5,$6,'active',true,$7,'qa-1','fa','Asia/Tehran',
               false,NULL,$8,$9,0,NULL)
       ON CONFLICT (user_id) DO UPDATE SET
         email=EXCLUDED.email,
         phone_number=EXCLUDED.phone_number,
         password_hash=EXCLUDED.password_hash,
         salt=EXCLUDED.salt,
         role=EXCLUDED.role,
         status='active',
         onboarding_completed=true,
         terms_accepted_at=EXCLUDED.terms_accepted_at,
         terms_version='qa-1',
         preferred_language='fa',
         timezone='Asia/Tehran',
         must_change_password=false,
         first_name=EXCLUDED.first_name,
         last_name=EXCLUDED.last_name,
         failed_login_count=0,
         password_changed_at=NULL`,
      [
        user.user_id,
        user.email,
        user.phone,
        passwordHash,
        salt,
        user.role,
        S.QA_NOW,
        user.first_name_fa,
        user.last_name_fa,
      ],
    );
    if (user.role === 'patient') {
      const existing = await client.query(
        `SELECT patient_id FROM user_profiles.patients
          WHERE user_id=$1::uuid AND is_self=true LIMIT 1`,
        [user.user_id],
      );
      if (existing.rowCount) {
        await client.query(
          `UPDATE user_profiles.patients
              SET first_name=$2, last_name=$3, preferred_language='fa',
                  timezone='Asia/Tehran', status='active', updated_at=now()
            WHERE patient_id=$1::uuid`,
          [existing.rows[0].patient_id, user.first_name_fa, user.last_name_fa],
        );
      } else {
        await client.query(
          `INSERT INTO user_profiles.patients
             (patient_id, user_id, first_name, last_name, is_self,
              preferred_language, timezone, status)
           VALUES ($1,$2,$3,$4,true,'fa','Asia/Tehran','active')`,
          [S.uuidFrom(`patient:${user.user_id}`), user.user_id, user.first_name_fa, user.last_name_fa],
        );
      }
    }
  }

  const pharmacistUsers = users.filter((user) => user.role === 'pharmacist');
  for (const provider of pharmacistUsers) {
    const pharmacistId =
      provider.pharmacist_id ?? S.uuidFrom(`pharmacist:${provider.user_id}`);
    const licenseNumber = provider.license_number ?? null;
    const existingPharmacist = await client.query(
      `SELECT pharmacist_id FROM user_profiles.pharmacists WHERE user_id=$1::uuid`,
      [provider.user_id],
    );
    if (existingPharmacist.rowCount) {
      await client.query(
        `UPDATE user_profiles.pharmacists
            SET first_name=$2, last_name=$3, license_number=$4, updated_at=now()
          WHERE pharmacist_id=$1::uuid`,
        [existingPharmacist.rows[0].pharmacist_id, provider.first_name_fa, provider.last_name_fa, licenseNumber],
      );
    } else {
      await client.query(
        `INSERT INTO user_profiles.pharmacists
           (pharmacist_id, user_id, first_name, last_name, license_number)
         VALUES ($1,$2,$3,$4,$5)`,
        [pharmacistId, provider.user_id, provider.first_name_fa, provider.last_name_fa, licenseNumber],
      );
    }
    const resolvedPharmacist = await client.query(
      `SELECT pharmacist_id FROM user_profiles.pharmacists WHERE user_id=$1::uuid`,
      [provider.user_id],
    );
    const providerProfileId =
      provider.provider_profile_id ?? S.uuidFrom(`provider-profile:${provider.user_id}`);
    await client.query(
      `INSERT INTO pharmacist_services.provider_profiles
         (provider_profile_id, user_id, pharmacist_id, verification_status,
          accepting_cases, free_form_enabled, max_active_cases, specialties,
          verified_by, verified_at, created_at, updated_at)
       VALUES ($1,$2,$3,'verified',true,true,10,'{}'::text[],$4,$5,$5,$5)
       ON CONFLICT (user_id) DO UPDATE SET
         pharmacist_id=EXCLUDED.pharmacist_id,
         verification_status='verified',
         accepting_cases=true,
         free_form_enabled=true,
         max_active_cases=10,
         specialties='{}'::text[],
         verified_by=EXCLUDED.verified_by,
         verified_at=EXCLUDED.verified_at,
         updated_at=EXCLUDED.updated_at`,
      [providerProfileId, provider.user_id, resolvedPharmacist.rows[0].pharmacist_id, S.ADMIN_USER.user_id, S.QA_NOW],
    );
  }
}

async function ensureServiceType(client) {
  const existing = await client.query(
    `SELECT service_type_id FROM service_case.service_types
      WHERE domain=$1 AND key=$2 AND version=1`,
    [S.CATALOG.domain, S.CATALOG.serviceTypeKey],
  );
  if (existing.rowCount) {
    await client.query(
      `UPDATE service_case.service_types
          SET name_fa=$2, active=true, effective_from=$3,
              validation_status='validated',
              approval_status='engineering_validated',
              schema_version=1, updated_at=now()
        WHERE service_type_id=$1::uuid`,
      [existing.rows[0].service_type_id, S.CATALOG.serviceTypeNameFa, S.QA_NOW],
    );
    return existing.rows[0].service_type_id;
  }
  const id = S.uuidFrom('service-type:text_consultation:v1');
  await client.query(
    `INSERT INTO service_case.service_types
       (service_type_id, domain, key, name_fa, version, active,
        effective_from, validation_status, schema_version, approval_status,
        created_at, updated_at)
     VALUES ($1,$2,$3,$4,1,true,$5,'validated',1,'engineering_validated',$5,$5)`,
    [id, S.CATALOG.domain, S.CATALOG.serviceTypeKey, S.CATALOG.serviceTypeNameFa, S.QA_NOW],
  );
  return id;
}

async function ensureIntegrations(client) {
  // resetBusinessTables clears lifecycle tables except lifecycle_policies;
  // re-seed the explicit BLOCKED register so no external provider is implied.
  const rows = [
    ['psp_provider', 'provider', 'psp_provider', 'PSP not selected; no simulated payment'],
    ['callback_signature', 'provider', 'callback_signature', 'PSP callback contract not approved'],
    ['push_provider', 'provider', 'notification_templates_locale', 'No Push provider integration'],
    ['sms_provider', 'provider', 'notification_templates_locale', 'No SMS gateway integration'],
    ['malware_scanner', 'provider', 'malware_scanner_vendor', 'Scanner adapter is fail-closed'],
    ['monitoring_stack', 'operations', 'monitoring_stack', 'Monitoring stack not selected'],
    ['alert_thresholds', 'operations', 'alert_thresholds', 'Thresholds not approved'],
    ['on_call_owner', 'operations', 'on_call_owner', 'On-call owner not assigned'],
    ['consent_legal_text', 'legal', 'consent_legal_text', 'Legal wording not approved'],
    ['notification_templates', 'product', 'notification_templates_locale', 'Templates/locale not approved'],
    ['staging_production', 'release', 'staging_production_authorization', 'No release authorization'],
  ];
  for (const [key, category, decisionKey, reason] of rows) {
    await client.query(
      `INSERT INTO consultation_lifecycle.integrations
         (integration_key, category, provider, status, decision_key, reason)
       VALUES ($1, $2, NULL, 'blocked', $3, $4)
       ON CONFLICT (integration_key) DO UPDATE SET
         status='blocked', decision_key=EXCLUDED.decision_key,
         reason=EXCLUDED.reason, updated_at=now()`,
      [key, category, decisionKey, reason],
    );
  }
}

async function ensureTechnicalPolicies(client) {
  // Local QA technical policies ONLY. No legal/medical/provider/product value
  // is invented: these are shape-valid engineering defaults required by the
  // existing workers so they fail closed consistently instead of emitting
  // POLICY_NOT_EFFECTIVE noise. Product/legal text stays null.
  const policies = {
    safety: {
      policy_version: 'qa-engineering-1',
      notice_templates: {
        scope_notice_fa: 'ADMIN_APPROVAL_REQUIRED',
        emergency_notice_fa: 'ADMIN_APPROVAL_REQUIRED',
        consultation_notice_fa: 'ADMIN_APPROVAL_REQUIRED',
      },
      emergency_topic_keys: [],
      allowed_referral_domains: [],
      legal_approval_pending: true,
      emergency_detection_rules_pending: true,
    },
    files: {
      policy_version: 'qa-engineering-1',
      storage_dir: '/tmp/yara-qa-attachments',
      max_bytes: 10 * 1024 * 1024,
      max_files_per_case: 5,
      signed_url_ttl_seconds: 300,
      allowed_mime_types: ['image/jpeg', 'image/png', 'application/pdf'],
    },
    assignment: {
      timezone: 'Asia/Tehran',
      offer_ttl_minutes: S.LIFECYCLE_DEFAULTS.acceptance_due_minutes,
      topic_match_weight: 1,
      intent_match_weight: 1,
      load_balance_weight: 1,
      availability_weight: 1,
      priority_weights: {},
      concurrent_chat_limit_unapproved: true,
    },
    follow_up: { max_followups: 3 },
    consent: {
      policy_version: 'qa-engineering-1',
      max_ttl_minutes: 60,
      approved_purposes: {},
      legal_approval_pending: true,
    },
    notifications: {
      template_version: 'qa-engineering-1',
      outbox_max_attempts: 3,
      templates: {},
      template_approval_pending: true,
    },
    refund: {
      policy_version: 'qa-engineering-1',
      allowed_reasons: [],
      partial_refund_enabled: false,
      automatic_refunds_enabled: false,
      refund_approval_permission: 'consultation.commerce.manage',
    },
    scanner: {
      policy_version: 'qa-engineering-1',
      max_attempts: 3,
      lease_seconds: 60,
      fail_closed: true,
      vendor_decision_pending: true,
    },
    payment_reconciliation: {
      policy_version: 'qa-engineering-1',
      interval_minutes: 5,
      max_attempts: 3,
      stale_after_minutes: 30,
      psp_decision_pending: true,
    },
  };
  for (const [key, config] of Object.entries(policies)) {
    await client.query(
      `INSERT INTO service_case.service_policies
         (policy_id, domain, key, version, config, active, effective_from,
          validation_status, schema_version, approval_status, created_at)
       VALUES (gen_random_uuid(), $1, $2, 1, $3::jsonb, true, $4,
          'validated', 1, 'engineering_validated', $4)
       ON CONFLICT (domain, key, version) DO UPDATE SET
         config=EXCLUDED.config, active=true,
         effective_from=EXCLUDED.effective_from,
         validation_status='validated', approval_status='engineering_validated'`,
      [S.CATALOG.domain, key, JSON.stringify(config), S.QA_NOW],
    );
  }
}

async function ensureProviderAvailability(client) {
  // Launch-readiness: the provider queue filters on LIVE availability and
  // capability. Seed EVERY deterministic QA pharmacist with an always-open
  // window and a free-form capability; never invent a product catalogue.
  const pharmacists = S.ALL_USERS.filter((user) => user.role === 'pharmacist');
  for (const pharmacist of pharmacists) {
    const profile = await client.query(
      `SELECT provider_profile_id FROM pharmacist_services.provider_profiles
        WHERE user_id=$1::uuid`,
      [pharmacist.user_id],
    );
    if (!profile.rowCount) continue;
    const profileId = profile.rows[0].provider_profile_id;
    await client.query(
      `INSERT INTO pharmacist_services.capabilities
         (capability_id, provider_profile_id, topic_id, intent_id, active)
       VALUES (gen_random_uuid(), $1, NULL, NULL, true)
       ON CONFLICT DO NOTHING`,
      [profileId],
    );
    for (let day = 0; day <= 6; day += 1) {
      await client.query(
        `INSERT INTO pharmacist_services.availability
           (availability_id, provider_profile_id, weekday, start_minute, end_minute)
         SELECT gen_random_uuid(), $1, $2, 0, 1440
          WHERE NOT EXISTS (
            SELECT 1 FROM pharmacist_services.availability
             WHERE provider_profile_id=$1 AND weekday=$2)`,
        [profileId, day],
      );
    }
  }
}

async function ensureTerminalAccessWindows(client) {
  // R1 §25: terminal cases keep a server-recorded 72-hour access window.
  // Legacy rows without it fail closed; QA rows must be explicit.
  const expiry = new Date(
    new Date(S.QA_NOW).getTime() + S.LIFECYCLE_DEFAULTS.record_access_hours * 3600000,
  ).toISOString();
  await client.query(
    `UPDATE service_case.service_cases
        SET access_expires_at=coalesce(access_expires_at, $1::timestamptz)
      WHERE status IN ('completed','cancelled','refunded','answered','referred')`,
    [expiry],
  );
}

async function ensureCatalog(client, serviceTypeId) {
  const topicIds = S.CATALOG.topics.map((topic) => S.topicId(topic.key));
  const intentIds = S.CATALOG.intents.map((intent) => S.intentId(intent.key));
  // Launch-readiness: keep only the deterministic QA catalog rows, but DO NOT
  // delete SLA / service policies. Those are owner-decided and required by the
  // real submit/assignment flow. No unapproved topic/intent is product-active.
  await client.query(
    `DELETE FROM service_case.service_topics
      WHERE parent_topic_id IS NOT NULL
        AND NOT (topic_id = ANY($1::uuid[]))`,
    [topicIds],
  );
  await client.query(
    `DELETE FROM service_case.service_topics
      WHERE parent_topic_id IS NULL
        AND NOT (topic_id = ANY($1::uuid[]))`,
    [topicIds],
  );
  await client.query(
    `DELETE FROM service_case.service_intents
      WHERE NOT (intent_id = ANY($1::uuid[]))`,
    [intentIds],
  );
  await client.query(
    `DELETE FROM service_case.pricing_configs
      WHERE NOT (pricing_config_id = $1::uuid)`,
    [S.PRICING_CONFIG_ID],
  );

  const unapproved = 'awaiting_product_approval';
  for (const topic of S.CATALOG.topics.filter((item) => item.parent === null)) {
    await client.query(
      `INSERT INTO service_case.service_topics
         (topic_id, domain, key, name_fa, version, parent_topic_id,
          group_key, sort_order, form_schema_id, out_of_scope, active,
          effective_from, validation_status, schema_version, approval_status,
          product_approved_at, product_approved_by, created_at, updated_at)
       VALUES ($1,$2,$3,$4,1,NULL,'qa_base',$5,NULL,false,false,NULL,
               'pending',1,$7,NULL,NULL,$6,$6)
       ON CONFLICT (topic_id) DO UPDATE SET
         name_fa=EXCLUDED.name_fa, sort_order=EXCLUDED.sort_order,
         active=false, validation_status='pending', approval_status=$7,
         product_approved_at=NULL, product_approved_by=NULL,
         updated_at=EXCLUDED.updated_at`,
      [S.topicId(topic.key), S.CATALOG.domain, topic.key, topic.name_fa, topic.sort_order, S.QA_NOW, unapproved],
    );
  }
  for (const topic of S.CATALOG.topics.filter((item) => item.parent !== null)) {
    await client.query(
      `INSERT INTO service_case.service_topics
         (topic_id, domain, key, name_fa, version, parent_topic_id,
          group_key, sort_order, form_schema_id, out_of_scope, active,
          effective_from, validation_status, schema_version, approval_status,
          product_approved_at, product_approved_by, created_at, updated_at)
       VALUES ($1,$2,$3,$4,1,$5,'qa_base',$6,NULL,false,false,NULL,
               'pending',1,$8,NULL,NULL,$7,$7)
       ON CONFLICT (topic_id) DO UPDATE SET
         name_fa=EXCLUDED.name_fa, parent_topic_id=EXCLUDED.parent_topic_id,
         sort_order=EXCLUDED.sort_order, active=false,
         validation_status='pending', approval_status=$8,
         product_approved_at=NULL, product_approved_by=NULL,
         updated_at=EXCLUDED.updated_at`,
      [S.topicId(topic.key), S.CATALOG.domain, topic.key, topic.name_fa, S.topicId(topic.parent), topic.sort_order, S.QA_NOW, unapproved],
    );
  }
  for (const intent of S.CATALOG.intents) {
    await client.query(
      `INSERT INTO service_case.service_intents
         (intent_id, domain, key, name_fa, version, group_key, sort_order,
          form_schema_id, requires_review, active, effective_from,
          validation_status, schema_version, approval_status,
          product_approved_at, product_approved_by, created_at, updated_at)
       VALUES ($1,$2,$3,$4,1,'qa_base',$5,NULL,false,false,NULL,
               'pending',1,$7,NULL,NULL,$6,$6)
       ON CONFLICT (intent_id) DO UPDATE SET
         name_fa=EXCLUDED.name_fa, sort_order=EXCLUDED.sort_order,
         active=false, effective_from=NULL, validation_status='pending',
         approval_status=$7, product_approved_at=NULL,
         product_approved_by=NULL, updated_at=EXCLUDED.updated_at`,
      [S.intentId(intent.key), S.CATALOG.domain, intent.key, intent.name_fa, intent.sort_order, S.QA_NOW, unapproved],
    );
  }
  await client.query(
    `INSERT INTO service_case.pricing_configs
       (pricing_config_id, service_type_id, version, amount_minor, currency,
        commission_bps, active, effective_from, validation_status,
        schema_version, approval_status, provider_share_minor,
        platform_share_minor, created_at)
     VALUES ($1,$2,1,$3,$4,$5,true,$6,'validated',1,
             'engineering_validated',NULL,NULL,$6)
     ON CONFLICT (pricing_config_id) DO UPDATE SET
       service_type_id=EXCLUDED.service_type_id,
       amount_minor=EXCLUDED.amount_minor,
       currency=EXCLUDED.currency,
       commission_bps=EXCLUDED.commission_bps,
       active=true, effective_from=EXCLUDED.effective_from,
       validation_status='validated', approval_status='engineering_validated',
       provider_share_minor=NULL, platform_share_minor=NULL`,
    [
      S.PRICING_CONFIG_ID,
      serviceTypeId,
      S.CATALOG.pricing.amount_minor,
      S.CATALOG.pricing.currency,
      S.CATALOG.pricing.commission_bps,
      S.QA_NOW,
    ],
  );

  // Idempotently install the OWNER-DECIDED numeric SLA policy (R1 §15).
  const sla = S.LIFECYCLE_DEFAULTS;
  await client.query(
    `INSERT INTO service_case.sla_policies
       (sla_policy_id, service_type_id, priority, version,
        acceptance_due_minutes, first_response_due_minutes,
        final_answer_due_minutes, patient_reply_due_minutes,
        warning_minutes, active, effective_from, validation_status,
        approval_status, created_at)
     VALUES (gen_random_uuid(), $1::uuid, 'standard', 1,
        $2, $3, $4, $4, $5, true, $6, 'validated',
        'engineering_validated', $6)
     ON CONFLICT (service_type_id, priority, version) DO UPDATE SET
       acceptance_due_minutes=EXCLUDED.acceptance_due_minutes,
       first_response_due_minutes=EXCLUDED.first_response_due_minutes,
       final_answer_due_minutes=EXCLUDED.final_answer_due_minutes,
       patient_reply_due_minutes=EXCLUDED.patient_reply_due_minutes,
       warning_minutes=EXCLUDED.warning_minutes, active=true,
       effective_from=EXCLUDED.effective_from,
       validation_status='validated', approval_status='engineering_validated'`,
    [
      serviceTypeId,
      sla.acceptance_due_minutes,
      sla.response_due_minutes,
      sla.chat_duration_hours * 60,
      sla.chat_warning_minutes,
      S.QA_NOW,
    ],
  );

  const policies = [
    ['safety', {
      policy_version: 'owner_frozen_2026_11_07',
      notice_templates: {
        scope_notice_fa: 'ADMIN_APPROVAL_REQUIRED',
        emergency_notice_fa: 'ADMIN_APPROVAL_REQUIRED',
        consultation_notice_fa: 'ADMIN_APPROVAL_REQUIRED',
      },
      emergency_topic_keys: [],
      allowed_referral_domains: [],
      legal_approval_pending: true,
      emergency_detection_rules_pending: true,
    }],
    ['assignment', {
      timezone: 'Asia/Tehran',
      offer_ttl_minutes: sla.acceptance_due_minutes,
      topic_match_weight: 1,
      intent_match_weight: 1,
      load_balance_weight: 1,
      availability_weight: 1,
      priority_weights: {},
      concurrent_chat_limit_unapproved: true,
    }],
  ];
  for (const [key, config] of policies) {
    await client.query(
      `INSERT INTO service_case.service_policies
         (policy_id, domain, key, version, config, active, effective_from,
          validation_status, schema_version, approval_status, created_at)
       VALUES (gen_random_uuid(), $1, $2, 1, $3::jsonb, true, $4,
          'validated', 1, 'engineering_validated', $4)
       ON CONFLICT (domain, key, version) DO UPDATE SET
         config=EXCLUDED.config, active=true,
         effective_from=EXCLUDED.effective_from,
         validation_status='validated', approval_status='engineering_validated'`,
      [S.CATALOG.domain, key, JSON.stringify(config), S.QA_NOW],
    );
  }
}

async function upsert(client, table, conflictColumns, columns, values) {
  const conflict = conflictColumns.join(', ');
  const placeholders = columns.map((_, index) => `$${index + 1}`).join(', ');
  const updates = columns
    .filter((column) => !conflictColumns.includes(column) && column !== 'created_at')
    .map((column) => `${column}=EXCLUDED.${column}`);
  if (!updates.length) updates.push(`${conflictColumns[0]}=EXCLUDED.${conflictColumns[0]}`);
  await client.query(
    `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${placeholders})
     ON CONFLICT (${conflict}) DO UPDATE SET ${updates.join(', ')}`,
    values,
  );
}

function buildPlan() {
  // All 18 accounts exist in the honest DB. S18 gets only its honest baseline
  // state here; its contract-violating active plans live in the isolated DB.
  const scenarioPlans = S.SCENARIOS.map((scenario) => {
    const index = S.SCENARIO_INDEX[scenario.id];
    const state = scenario.state;
    const caseSpecs =
      state.cases === 'all'
        ? S.FROZEN.CASE_STATUSES.map((status, statusIndex) => ({
            status,
            case_id: S.caseIdFor(scenario.id, status),
            case_number: S.caseNumberFor(index, statusIndex + 1),
            status_index: statusIndex + 1,
          }))
        : state.cases.map((item, localIndex) => ({
            status: item.status,
            case_id: item.case_id ?? S.caseIdFor(scenario.id, item.status, localIndex + 1),
            case_number: S.caseNumberFor(index, S.FROZEN.CASE_STATUSES.indexOf(item.status) + 1),
            status_index: S.FROZEN.CASE_STATUSES.indexOf(item.status) + 1,
          }));
    const mediaCase =
      caseSpecs.find((item) => item.status === 'in_consultation') ??
      caseSpecs.find((item) => item.status === 'completed') ??
      caseSpecs[0] ??
      null;
    return {
      scenario,
      user: S.scenarioUser(scenario.id),
      state,
      cases: caseSpecs,
      mediaCaseId: state.messages || state.attachments ? mediaCase?.case_id ?? null : null,
      conversationId: state.messages || state.attachments ? S.conversationIdFor(mediaCase?.case_id ?? scenario.id) : null,
    };
  });

  const cases = scenarioPlans.flatMap((plan) =>
    plan.cases.map((item) => ({ ...item, scenario_id: plan.scenario.id, user_id: plan.user.user_id })),
  );

  const allowedCaseIds = cases.map((item) => item.case_id);
  const allowedWalletIds = scenarioPlans.map((plan) => S.walletIdFor(plan.user.user_id));
  const allowedQuotaIds = scenarioPlans.map((plan) => S.quotaIdFor(plan.user.user_id));
  const allowedLedgerIds = [];
  const allowedTrialConsumptionIds = [];
  const allowedOrderIds = [];
  const allowedSubscriptionIds = [];

  for (const plan of scenarioPlans) {
    const sid = plan.scenario.id;
    if (plan.state.wallet.cash_minor > 0) {
      allowedLedgerIds.push(S.uuidFrom(`ledger:${sid}:cash`));
    }
    if (plan.state.wallet.compensatory_minor > 0) {
      allowedLedgerIds.push(S.uuidFrom(`ledger:${sid}:compensatory`));
    }
    if (plan.state.trial.remaining_count < plan.state.trial.initial_count) {
      allowedTrialConsumptionIds.push(S.uuidFrom(`trial-consumption:${sid}:1`));
    }
    if (plan.state.duplicateOrder) {
      allowedOrderIds.push(S.orderIdFor(sid));
      allowedTrialConsumptionIds.push(S.uuidFrom(`trial-consumption:${sid}:order`));
    }
    if (plan.state.proQuota > 0) {
      allowedSubscriptionIds.push(S.subscriptionIdFor(plan.user.user_id));
    }
  }

  return {
    scenarioPlans,
    cases,
    allowedCaseIds,
    allowedWalletIds,
    allowedQuotaIds,
    allowedLedgerIds,
    allowedTrialConsumptionIds,
    allowedOrderIds,
    allowedSubscriptionIds,
    foreignCaseId: S.caseIdFor('S02-full', 'in_consultation'),
    notFoundCaseId: S.QA_CASE_IDS.notFound,
  };
}

async function withBusinessTransaction(client, work) {
  await client.query('BEGIN');
  try {
    await client.query(`SET LOCAL ROLE "${S.RLS_ROLE}"`);
    await client.query(
      `SELECT set_config('app.user_id', '', true),
              set_config('app.rls_actor_role', '', true),
              set_config('app.rls_permissions', '', true),
              set_config('app.rls_service', 'pharmacist-ops', true)`,
    );
    await work();
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}

async function insertWallet(client, plan) {
  const { user, state, scenario } = plan;
  const walletId = S.walletIdFor(user.user_id);
  await upsert(
    client,
    'consultation_commerce.user_wallets',
    ['user_id'],
    ['wallet_id', 'user_id', 'cash_minor', 'compensatory_minor', 'currency', 'created_at', 'updated_at'],
    [walletId, user.user_id, state.wallet.cash_minor, state.wallet.compensatory_minor, S.FROZEN.CURRENCY, S.QA_NOW, S.QA_NOW],
  );
  const credits = [
    ['cash', state.wallet.cash_minor],
    ['compensatory', state.wallet.compensatory_minor],
  ];
  for (const [balanceType, amount] of credits) {
    if (amount <= 0) continue;
    await upsert(
      client,
      'consultation_commerce.wallet_ledger_entries',
      ['idempotency_key'],
      ['entry_id', 'wallet_id', 'user_id', 'balance_type', 'direction', 'amount_minor', 'reason', 'reference_type', 'reference_id', 'idempotency_key', 'policy_snapshot', 'created_at'],
      [
        S.uuidFrom(`ledger:${scenario.id}:${balanceType}`),
        walletId,
        user.user_id,
        balanceType,
        'credit',
        amount,
        'qa_seed_initial_balance',
        'qa_seed',
        null,
        `qa:${scenario.id}:initial-${balanceType}`,
        { ...S.QA_SEED_MARKER, balance_type: balanceType },
        S.QA_NOW,
      ],
    );
  }
}

async function insertTrial(client, plan, mediaCaseId) {
  const { user, state, scenario } = plan;
  await upsert(
    client,
    'consultation_commerce.free_trial_quotas',
    ['user_id'],
    ['quota_id', 'user_id', 'initial_count', 'remaining_count', 'wiped_by_pro', 'wiped_at', 'created_at'],
    [
      S.quotaIdFor(user.user_id),
      user.user_id,
      state.trial.initial_count,
      state.trial.remaining_count,
      state.trial.wiped_by_pro,
      state.trial.wiped_by_pro ? S.QA_NOW : null,
      S.QA_NOW,
    ],
  );
  // Idempotent: stale consumptions from an older seed version are removed.
  // S12's single consumption is written by insertDuplicateOrder(), not here.
  await client.query(
    `DELETE FROM consultation_commerce.trial_consumptions WHERE user_id=$1::uuid`,
    [user.user_id],
  );
  const consumed = state.trial.initial_count - state.trial.remaining_count;
  if (consumed > 0 && !state.trial.wiped_by_pro && !state.duplicateOrder && mediaCaseId) {
    await upsert(
      client,
      'consultation_commerce.trial_consumptions',
      ['idempotency_key'],
      ['consumption_id', 'user_id', 'case_id', 'service_type_key', 'idempotency_key', 'restored_at', 'restore_reason', 'consumed_at'],
      [
        S.uuidFrom(`trial-consumption:${scenario.id}:1`),
        user.user_id,
        mediaCaseId,
        'pharmacist',
        `qa:${scenario.id}:trial:1`,
        null,
        null,
        S.QA_NOW,
      ],
    );
  }
}

async function insertSubscription(client, plan) {
  const { user, state } = plan;
  const subscriptionId = S.subscriptionIdFor(user.user_id);
  await client.query(
    `DELETE FROM consultation_commerce.user_subscriptions
      WHERE user_id=$1::uuid AND NOT (subscription_id=$2::uuid)`,
    [user.user_id, subscriptionId],
  );
  await upsert(
    client,
    'consultation_commerce.user_subscriptions',
    ['subscription_id'],
    ['subscription_id', 'user_id', 'plan_key', 'plan_snapshot', 'started_at', 'ends_at', 'quota_total', 'quota_used', 'status', 'created_at'],
    [
      subscriptionId,
      user.user_id,
      `pro_${state.proQuota}`,
      {
        qa_only: true,
        qa_sentinel: 'NOT_A_PRODUCT_DURATION',
        plan_key: `pro_${state.proQuota}`,
        quota_per_period: state.proQuota,
        price_minor: null,
        duration_days: null,
        plan_active: false,
        owner_decision_pending: true,
        order_id: null,
      },
      S.QA_NOW,
      S.QA_FAR_FUTURE,
      state.proQuota,
      0,
      'active',
      S.QA_NOW,
    ],
  );
}

async function insertDuplicateOrder(client, plan) {
  const { user, scenario, state } = plan;
  const caseId = S.QA_CASE_IDS.duplicateOrder;
  const orderId = S.orderIdFor(scenario.id);
  const idempotencyKey = `qa:${scenario.id}:order:1`;
  await upsert(
    client,
    'consultation_commerce.consultation_orders',
    ['case_id'],
    ['order_id', 'case_id', 'user_id', 'method', 'service_type_key', 'status', 'amount_minor', 'currency', 'policy_snapshot', 'price_snapshot', 'idempotency_key', 'gateway_error_code', 'created_at'],
    [
      orderId,
      caseId,
      user.user_id,
      'free_trial',
      'pharmacist',
      'entitlement_consumed',
      0,
      S.FROZEN.CURRENCY,
      { ...S.QA_SEED_MARKER, order_reason: 'duplicate_order_conflict' },
      S.PRICE_SNAPSHOT,
      idempotencyKey,
      null,
      S.QA_NOW,
    ],
  );
  await upsert(
    client,
    'consultation_commerce.trial_consumptions',
    ['idempotency_key'],
    ['consumption_id', 'user_id', 'case_id', 'service_type_key', 'idempotency_key', 'restored_at', 'restore_reason', 'consumed_at'],
    [
      S.uuidFrom(`trial-consumption:${scenario.id}:order`),
      user.user_id,
      caseId,
      'pharmacist',
      `trial:${idempotencyKey}`,
      null,
      null,
      S.QA_NOW,
    ],
  );
  if (state.trial.remaining_count >= state.trial.initial_count) {
    throw new Error(`S12 trial state inconsistent: ${scenario.id}`);
  }
}

async function insertCase(client, cfg, record, serviceTypeId) {
  const statusIndex = S.FROZEN.CASE_STATUSES.indexOf(record.status) + 1;
  const createdAt = new Date(Date.parse(S.QA_NOW) + statusIndex * 60_000);
  const assignedProvider = [
    'accepted',
    'awaiting_patient',
    'in_consultation',
    'referred',
    'answered',
    'completed',
    'cancelled',
    'refunded',
  ].includes(record.status)
    ? S.PROVIDER_USER.user_id
    : null;
  const submittedAt = record.status === 'draft' ? null : new Date(Date.parse(S.QA_NOW) + 61_000);
  const acceptedAt = statusIndex >= 5 ? new Date(Date.parse(S.QA_NOW) + 4 * 60_000) : null;
  const completedAt = record.status === 'completed' ? new Date(Date.parse(S.QA_NOW) + 60 * 60_000) : null;
  const catalogSnapshot = {
    service_type: {
      service_type_id: serviceTypeId,
      key: S.CATALOG.serviceTypeKey,
      name_fa: S.CATALOG.serviceTypeNameFa,
      version: 1,
    },
    topic: {
      topic_id: S.topicId('general'),
      key: 'general',
      name_fa: 'عمومی',
      version: 1,
    },
    intent: {
      intent_id: S.intentId('usage'),
      key: 'usage',
      name_fa: 'نحوهٔ استفاده',
      version: 1,
    },
    pricing: { ...S.CATALOG.pricing },
  };
  const policySnapshot = {
    ...S.QA_SEED_MARKER,
    captured_at: S.QA_NOW,
    policy_snapshot_version: 1,
    open_decisions: [...S.OPEN_DECISION_KEYS],
  };
  await upsert(
    client,
    'service_case.service_cases',
    ['case_id'],
    [
      'case_id', 'case_number', 'domain', 'service_type_id', 'service_type_key',
      'service_type_version', 'owner_user_id', 'patient_user_id', 'topic_id',
      'intent_id', 'catalog_snapshot', 'question_encrypted', 'form_schema_id',
      'form_schema_version', 'priority', 'status', 'assigned_provider_user_id',
      'conversation_id', 'price_snapshot', 'payment_id', 'sla_policy_id',
      'acceptance_due_at', 'first_response_due_at', 'final_answer_due_at',
      'patient_reply_due_at', 'sla_warning_at', 'sla_breached_at',
      'first_response_at', 'submitted_at', 'accepted_at', 'resolved_at',
      'completed_at', 'cancelled_by', 'cancellation_reason', 'referral_id',
      'final_answer_message_id', 'follow_up_count', 'version',
      'create_dedupe_key', 'created_at', 'policy_snapshot',
      'policy_snapshot_version',
    ],
    [
      record.case_id,
      record.case_number,
      S.CATALOG.domain,
      serviceTypeId,
      S.CATALOG.serviceTypeKey,
      1,
      record.user_id,
      record.user_id,
      S.topicId('general'),
      S.intentId('usage'),
      catalogSnapshot,
      encryptQaText(cfg, S.QA_TEXT.question),
      null,
      null,
      'standard',
      record.status,
      assignedProvider,
      null,
      S.PRICE_SNAPSHOT,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      submittedAt,
      acceptedAt,
      null,
      completedAt,
      null,
      null,
      null,
      null,
      0,
      0,
      null,
      createdAt,
      policySnapshot,
      1,
    ],
  );
}

async function insertConversation(client, cfg, plan, mediaCaseId) {
  if (!mediaCaseId || !plan.conversationId) return;
  await upsert(
    client,
    'service_case.conversations',
    ['case_id'],
    ['conversation_id', 'case_id', 'status', 'last_message_seq', 'version', 'created_at', 'updated_at'],
    [plan.conversationId, mediaCaseId, 'open', 3, 0, S.QA_NOW, S.QA_NOW],
  );
  await client.query(
    `UPDATE service_case.service_cases
        SET conversation_id=$2::uuid, updated_at=now()
      WHERE case_id=$1::uuid`,
    [mediaCaseId, plan.conversationId],
  );
  const messages = [
    [1, plan.user.user_id, 'patient', 'text', S.QA_TEXT.patientMessage],
    [2, S.PROVIDER_USER.user_id, 'pharmacist', 'text', S.QA_TEXT.providerMessage],
    [3, S.PROVIDER_USER.user_id, 'pharmacist', 'final_answer', S.QA_TEXT.finalAnswer],
  ];
  for (const [seq, sender, role, type, plain] of messages) {
    await upsert(
      client,
      'service_case.messages',
      ['message_id'],
      ['message_id', 'conversation_id', 'case_id', 'sender_user_id', 'sender_role', 'message_type', 'content_encrypted', 'conversation_seq', 'dedupe_key', 'read_at', 'edited_at', 'deleted_at', 'created_at'],
      [
        S.messageIdFor(mediaCaseId, seq),
        plan.conversationId,
        mediaCaseId,
        sender,
        role,
        type,
        encryptQaText(cfg, plain),
        seq,
        null,
        null,
        null,
        null,
        new Date(Date.parse(S.QA_NOW) + seq * 60_000),
      ],
    );
  }
}

async function insertAttachments(client, plan, mediaCaseId) {
  if (!mediaCaseId || !plan.state.attachments) return;
  const rows = [
    {
      n: 1,
      mime: 'image/png',
      size: 20480,
      text: S.QA_TEXT.attachmentOne,
      scan_status: 'not_available',
      scan_state: 'quarantined',
      scan_attempts: 0,
    },
    {
      n: 2,
      mime: 'application/pdf',
      size: 51200,
      text: S.QA_TEXT.attachmentTwo,
      scan_status: 'scan_failed',
      scan_state: 'scan_failed',
      scan_attempts: 3,
    },
  ];
  for (const row of rows) {
    const attachmentId = S.attachmentIdFor(mediaCaseId, row.n);
    await upsert(
      client,
      'service_case.attachments',
      ['attachment_id'],
      [
        'attachment_id', 'case_id', 'message_id', 'owner_user_id',
        'storage_key', 'detected_mime_type', 'declared_mime_type',
        'size_bytes', 'sha256', 'dedupe_key', 'scan_status', 'scan_state',
        'scan_attempts', 'crypto_version', 'scan_last_error_code',
        'quarantined_at', 'created_at',
      ],
      [
        attachmentId,
        mediaCaseId,
        null,
        plan.user.user_id,
        `qa://consultation-commerce/${plan.scenario.id}/${attachmentId}`,
        row.mime,
        row.mime,
        row.size,
        createHash('sha256').update(row.text).digest('hex'),
        null,
        row.scan_status,
        row.scan_state,
        row.scan_attempts,
        2,
        null,
        S.QA_NOW,
        new Date(Date.parse(S.QA_NOW) + row.n * 60_000),
      ],
    );
  }
}

async function insertGlobalCommerce(client) {
  const providerWalletId = S.uuidFrom('provider-wallet:qa-1');
  await upsert(
    client,
    'consultation_commerce.provider_wallets',
    ['provider_user_id'],
    ['wallet_id', 'provider_user_id', 'balance_minor', 'settled_minor', 'currency', 'updated_at'],
    [providerWalletId, S.PROVIDER_USER.user_id, 1_000_000, 400_000, S.FROZEN.CURRENCY, S.QA_NOW],
  );
  await upsert(
    client,
    'consultation_commerce.provider_earnings',
    ['case_id'],
    ['earning_id', 'provider_user_id', 'case_id', 'amount_minor', 'rule_snapshot', 'status', 'created_at'],
    [
      S.PROVIDER_EARNING_ID,
      S.PROVIDER_USER.user_id,
      S.QA_CASE_IDS.completed,
      S.FROZEN.PROVIDER_SHARE_MINOR,
      {
        ...S.QA_SEED_MARKER,
        provider_share_minor: S.FROZEN.PROVIDER_SHARE_MINOR,
        platform_share_minor: S.FROZEN.PLATFORM_SHARE_MINOR,
        earning_trigger: 'final_answer_and_completed_case',
      },
      'credited',
      S.QA_NOW,
    ],
  );
  await upsert(
    client,
    'consultation_commerce.settlement_runs',
    ['idempotency_key'],
    [
      'run_id', 'provider_user_id', 'period_start', 'period_end',
      'gross_minor', 'reserved_minor', 'settleable_minor', 'status',
      'payment_reference', 'confirmed_by', 'confirmed_at',
      'policy_snapshot', 'idempotency_key', 'created_at',
    ],
    [
      S.SETTLEMENT_RUN_ID,
      S.PROVIDER_USER.user_id,
      S.QA_NOW,
      new Date(Date.parse(S.QA_NOW) + S.FROZEN.SETTLEMENT_DAYS * 24 * 60 * 60 * 1000),
      S.FROZEN.PROVIDER_SHARE_MINOR,
      S.FROZEN.RESERVED_MINOR,
      0,
      'pending_review',
      null,
      null,
      null,
      {
        ...S.QA_SEED_MARKER,
        interval_days: S.FROZEN.SETTLEMENT_DAYS,
        reserved_minor: S.FROZEN.RESERVED_MINOR,
        mode: 'manual_bank_transfer',
      },
      'qa:settlement:1',
      S.QA_NOW,
    ],
  );
  await upsert(
    client,
    'consultation_commerce.operations_incidents',
    ['incident_id'],
    [
      'incident_id', 'domain', 'severity', 'impact', 'owner', 'status',
      'correlation_type', 'correlation_id', 'root_cause', 'fix_verification',
      'resolved_at', 'started_at',
    ],
    [
      S.INCIDENT_ID,
      'consultation_commerce',
      'low',
      'QA seed only; no PHI',
      'qa',
      'open',
      'qa_seed',
      S.ADMIN_USER.user_id,
      null,
      {},
      null,
      S.QA_NOW,
    ],
  );
  await upsert(
    client,
    'consultation_commerce.incident_actions',
    ['action_id'],
    ['action_id', 'incident_id', 'actor_user_id', 'action', 'note', 'created_at'],
    [
      S.INCIDENT_ACTION_ID,
      S.INCIDENT_ID,
      S.ADMIN_USER.user_id,
      'qa_seed_bootstrap',
      'deterministic local QA state',
      S.QA_NOW,
    ],
  );
  await upsert(
    client,
    'consultation_commerce.admin_action_logs',
    ['action_log_id'],
    ['action_log_id', 'actor_user_id', 'action', 'reason', 'target_type', 'target_id', 'created_at'],
    [
      S.ADMIN_LOG_ID,
      S.ADMIN_USER.user_id,
      'qa_seed_bootstrap',
      'deterministic local QA state',
      'qa_seed',
      null,
      S.QA_NOW,
    ],
  );
}

async function ensureLifecycleFixtures(client, cfg, serviceTypeId) {
  const fixtures = S.LIFECYCLE_FIXTURES;
  const lifecycleUser = S.QA_LIFECYCLE_USER;
  const provider = S.PROVIDER_USER;

  // The account must be able to consume ONE free trial on acceptance; no cash
  // is added, no PSP row and no payment success is fabricated.
  await upsert(
    client,
    'consultation_commerce.user_wallets',
    ['user_id'],
    ['wallet_id', 'user_id', 'cash_minor', 'compensatory_minor', 'currency', 'created_at', 'updated_at'],
    [S.walletIdFor(lifecycleUser.user_id), lifecycleUser.user_id, 0, 0, S.FROZEN.CURRENCY, S.QA_NOW, S.QA_NOW],
  );
  await upsert(
    client,
    'consultation_commerce.free_trial_quotas',
    ['user_id'],
    ['quota_id', 'user_id', 'initial_count', 'remaining_count', 'wiped_by_pro', 'wiped_at', 'created_at'],
    [S.quotaIdFor(lifecycleUser.user_id), lifecycleUser.user_id, S.FROZEN.INITIAL_TRIALS, S.FROZEN.INITIAL_TRIALS, false, null, S.QA_NOW],
  );

  const queueRecord = {
    case_id: fixtures.queue_case_id,
    case_number: fixtures.queue_case_number,
    status: 'awaiting_assignment',
    user_id: lifecycleUser.user_id,
    status_index: S.FROZEN.CASE_STATUSES.indexOf('awaiting_assignment') + 1,
  };
  const endRecord = {
    case_id: fixtures.end_request_case_id,
    case_number: fixtures.end_request_case_number,
    status: 'in_consultation',
    user_id: lifecycleUser.user_id,
    status_index: S.FROZEN.CASE_STATUSES.indexOf('in_consultation') + 1,
  };
  await insertCase(client, cfg, queueRecord, serviceTypeId);
  await insertCase(client, cfg, endRecord, serviceTypeId);

  // Free-form cases ONLY: the QA catalog is deliberately NOT product-approved
  // (K04), so no case may reference an unapproved topic/intent FK. These are
  // the deterministic cases a human tester uses for queue/accept/lifecycle.
  await client.query(
    `UPDATE service_case.service_cases
        SET topic_id=NULL, intent_id=NULL,
            acceptance_due_at=now() + ($2::int * interval '1 minute'),
            assigned_provider_user_id=NULL,
            response_cycle_started_at=NULL, response_cycle_due_at=NULL,
            chat_started_at=NULL
      WHERE case_id=$1::uuid`,
    [fixtures.queue_case_id, S.LIFECYCLE_DEFAULTS.acceptance_due_minutes],
  );
  await client.query(
    `UPDATE service_case.service_cases
        SET topic_id=NULL, intent_id=NULL,
            chat_started_at=now() - interval '1 hour',
            response_cycle_started_at=now(),
            response_cycle_due_at=now() + ($2::int * interval '1 minute'),
            end_requested_at=NULL, end_requested_by=NULL,
            appeal_deadline_at=now() + (72 * interval '1 hour'),
            access_expires_at=NULL
      WHERE case_id=$1::uuid`,
    [fixtures.end_request_case_id, S.LIFECYCLE_DEFAULTS.response_due_minutes],
  );

  // A REAL pending order: status pending_acceptance, amount 0, no charge.
  const pendingPriceSnapshot = {
    amount_minor: S.FROZEN.SINGLE_PRICE_MINOR,
    currency: S.FROZEN.CURRENCY,
    provider_share_minor: null,
    platform_share_minor: null,
    share_decision_pending: true,
    pricing_config_version: 2,
    captured_at: new Date().toISOString(),
    qa_seed: true,
  };
  await upsert(
    client,
    'consultation_commerce.consultation_orders',
    ['case_id'],
    ['order_id', 'case_id', 'user_id', 'method', 'service_type_key', 'status',
      'amount_minor', 'currency', 'policy_snapshot', 'price_snapshot',
      'idempotency_key', 'gateway_error_code', 'created_at'],
    [
      S.uuidFrom('order:lifecycle-queue:1'),
      fixtures.queue_case_id,
      lifecycleUser.user_id,
      fixtures.pending_order_method,
      fixtures.pending_order_service_type_key,
      fixtures.pending_order_status,
      0,
      S.FROZEN.CURRENCY,
      { ...S.QA_SEED_MARKER, lifecycle_fixture: 'pending_order', product_approval: false },
      pendingPriceSnapshot,
      fixtures.pending_order_idempotency_key,
      null,
      new Date().toISOString(),
    ],
  );

  // A REAL pending provider end request, so the APP lifecycle panel is
  // testable without pretending a notification or a completed workflow exists.
  await upsert(
    client,
    'consultation_lifecycle.end_requests',
    ['end_request_id'],
    ['end_request_id', 'case_id', 'provider_user_id', 'reason_code', 'note_encrypted',
      'status', 'patient_response', 'responded_at', 'created_at'],
    [
      S.uuidFrom('end-request:lifecycle:1'),
      fixtures.end_request_case_id,
      provider.user_id,
      fixtures.end_request_reason_code,
      null,
      fixtures.end_request_status,
      null,
      null,
      new Date().toISOString(),
    ],
  );
}

async function seedBusiness(client, cfg, plan, serviceTypeId) {
  await withBusinessTransaction(client, async () => {
    for (const scenarioPlan of plan.scenarioPlans) {
      await insertWallet(client, scenarioPlan);
      await insertTrial(client, scenarioPlan, scenarioPlan.mediaCaseId);
      if (scenarioPlan.state.proQuota > 0) {
        await insertSubscription(client, scenarioPlan);
      }
      if (scenarioPlan.state.duplicateOrder) {
        await insertDuplicateOrder(client, scenarioPlan);
      }
    }
    for (const record of plan.cases) {
      await insertCase(client, cfg, record, serviceTypeId);
    }
    for (const scenarioPlan of plan.scenarioPlans) {
      if (!scenarioPlan.mediaCaseId) continue;
      if (scenarioPlan.state.messages) {
        await insertConversation(client, cfg, scenarioPlan, scenarioPlan.mediaCaseId);
      }
      await insertAttachments(client, scenarioPlan, scenarioPlan.mediaCaseId);
    }
    await insertGlobalCommerce(client);
    await ensureLifecycleFixtures(client, cfg, serviceTypeId);
  });
}

async function setInvalidPlans(client) {
  await client.query(
    `UPDATE consultation_commerce.pro_plans
        SET active=true,
            price_minor=NULL,
            duration_days=NULL,
            approval_status='awaiting_product_approval'
      WHERE version=1 AND key IN ('pro_8','pro_15','pro_20')`,
  );
}

function writeManifest(cfg, plan, verification, invalidDb) {
  const manifest = {
    generated_at: new Date().toISOString(),
    kind: 'REAL_POSTGRESQL_SEED',
    not_the_app_fixture: true,
    database: cfg.dbName,
    host: cfg.host,
    port: cfg.port,
    db_user: cfg.user,
    db_password: '<provided by QA_DB_PASSWORD / local PostgreSQL; never stored here>',
    invalid_db: invalidDb,
    contract_violation: invalidDb,
    local_password_env: S.QA_PASSWORD_ENV,
    local_password_note: 'Documented local demo password; not a production secret.',
    medical_data_key_present: Boolean(cfg.medicalDataKey),
    rls_verification_role: S.RLS_ROLE,
    rls_verification_role_note: 'NOLOGIN + NOBYPASSRLS; used only through SET LOCAL ROLE.',
    scenario_count: S.SCENARIOS.length,
    active_scenario_count: invalidDb ? 1 : S.SCENARIOS.length,
    scenarios: S.scenarioCatalogue(),
    users: S.ALL_USERS.map((user) => ({
      key: user.key,
      scenario_id: user.scenario_id ?? null,
      user_id: user.user_id,
      email: user.email,
      phone: user.phone,
      role: user.role,
    })),
    cases: invalidDb ? [] : plan.cases,
    qa_ids: {
      deep_link_case_id: S.QA_CASE_IDS.deepLink,
      draft_case_id: S.QA_CASE_IDS.draft,
      completed_case_id: S.QA_CASE_IDS.completed,
      in_consultation_case_id: S.QA_CASE_IDS.inConsultation,
      pro_case_id: S.QA_CASE_IDS.proCase,
      duplicate_order_case_id: S.QA_CASE_IDS.duplicateOrder,
      not_found_case_id: S.QA_CASE_IDS.notFound,
      lifecycle_queue_case_id: S.QA_CASE_IDS.lifecycleQueue,
      lifecycle_end_request_case_id: S.QA_CASE_IDS.lifecycleEndRequest,
      foreign_case_id_for_403: plan?.foreignCaseId ?? S.caseIdFor('S02-full', 'in_consultation'),
    },
    lifecycle_fixtures: invalidDb ? [] : [
      {
        case_id: S.QA_CASE_IDS.lifecycleQueue,
        case_number: S.LIFECYCLE_FIXTURES.queue_case_number,
        owner_email: S.QA_LIFECYCLE_USER.email,
        status: 'awaiting_assignment',
        pending_order: S.LIFECYCLE_FIXTURES.pending_order_status,
        purpose_fa: 'صف داروساز / پذیرش / لغو پیش از پذیرش / مصرف اتمیک',
      },
      {
        case_id: S.QA_CASE_IDS.lifecycleEndRequest,
        case_number: S.LIFECYCLE_FIXTURES.end_request_case_number,
        owner_email: S.QA_LIFECYCLE_USER.email,
        status: 'in_consultation',
        pending_end_request: S.LIFECYCLE_FIXTURES.end_request_status,
        purpose_fa: 'پنل چرخه / تأیید یا اعتراض / نظرسنجی / گزارش / دسترسی ۷۲ ساعته',
      },
    ],
    frozen: {
      currency: S.FROZEN.CURRENCY,
      single_price_minor: S.FROZEN.SINGLE_PRICE_MINOR,
      provider_share_minor: S.FROZEN.PROVIDER_SHARE_MINOR,
      platform_share_minor: S.FROZEN.PLATFORM_SHARE_MINOR,
      reserved_minor: S.FROZEN.RESERVED_MINOR,
      settlement_days: S.FROZEN.SETTLEMENT_DAYS,
      initial_trials: S.FROZEN.INITIAL_TRIALS,
      plan_quotas: [...S.FROZEN.PLAN_QUOTAS],
      open_decision_keys: [...S.OPEN_DECISION_KEYS],
    },
    verification: verification ?? { status: 'SKIPPED_BY_FLAG', skipped_is_not_pass: true },
    caveats: [
      'S09/S10/S13 are transport/auth/throttle states and are NOT faked as DB rows.',
      'S18 is isolated in yara_consultation_qa_invalid and is a contract violation.',
      'S03 ends_at is a QA sentinel, not an owner-decided Pro duration.',
      'Pro prices and durations remain null; no active honest Pro plan exists.',
      'Numeric SLA values (30/15/24h/60m/72h/72h) and settlement calendar 14/28 are OWNER-DECIDED and installed as active technical policies.',
      'Legal/medical text, consent wording, emergency rules, PSP, scanner, viewer TTL, notification templates/locale, monitoring and on-call remain OPEN / fail-closed.',
      'The QA safety policy uses ADMIN_APPROVAL_REQUIRED placeholders only; it is NOT approved legal or medical wording.',
      'QA topics/intents are inactive and NOT product-approved (K04); deterministic lifecycle cases are free-form (topic_id/intent_id NULL).',
      'Public catalog service-info/pricing/sla/policies return 200 from active technical SLA/safety policies; they do NOT contain invented legal text.',
      'Attachment metadata/signed URL fails closed (ATTACHMENT_NOT_CLEAN / FILE_POLICY_NOT_CONFIGURED); no clean file or viewer grant is fabricated.',
      'Out-of-scope capabilities return 501 CAPABILITY_OUT_OF_SCOPE; no realtime/voice/video/health-record route is served.',
      'No audit, workflow, notification, outbox, payment, fabricated lifecycle notice or clean-attachment row is fabricated.',
      'PostgreSQL superusers bypass RLS by design; RLS was verified with a NOBYPASSRLS role.',
      'This seed is NOT production evidence and must not be migrated to Staging/Production.',
    ],
  };
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const file = invalidDb ? MANIFEST_INVALID : MANIFEST_HONEST;
  fs.writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  return file;
}

function writeEnvFile(cfg) {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const lines = [
    '# Local QA only. NO secret, token or password is stored in this file.',
    `NODE_ENV=test`,
    `PORT=3100`,
    `DB_HOST=${cfg.host}`,
    `DB_PORT=${cfg.port}`,
    `DB_USERNAME=${cfg.user}`,
    `DB_NAME=${cfg.dbName}`,
    `DB_SSL=false`,
    `DB_SYNCHRONIZE=false`,
    `AUTH_OTP_CONSOLE=true`,
    `CORS_ORIGINS=*`,
    '# Provide DB_PASSWORD, JWT_ACCESS_SECRET, JWT_REFRESH_SECRET and MEDICAL_DATA_KEY from your local backend .env / shell.',
  ];
  fs.writeFileSync(ENV_FILE, `${lines.join('\n')}\n`, 'utf8');
  return ENV_FILE;
}

async function seedHonestDatabase(cfg, opts) {
  if (opts.bootstrap) {
    await createDatabase(cfg, { drop: opts.reset });
    if (opts.migrate) runMigrations(cfg);
  }
  const client = await connect(targetClient(cfg));
  let serviceTypeId;
  let plan;
  try {
    if (opts.reset) await resetBusinessTables(client);
    await ensureRlsRole(client);
    await ensurePermissions(client);
    await ensureUsers(client, cfg);
    serviceTypeId = await ensureServiceType(client);
    await ensureCatalog(client, serviceTypeId);
    await ensureIntegrations(client);
    await ensureTechnicalPolicies(client);
    await ensureProviderAvailability(client);
    plan = buildPlan();
    await seedBusiness(client, cfg, plan, serviceTypeId);
    await ensureTerminalAccessWindows(client);
  } finally {
    await client.end();
  }
  const verification = opts.verify ? await verifyDatabase(cfg) : null;
  const manifest = writeManifest(cfg, plan, verification, false);
  const envFile = writeEnvFile(cfg);
  console.log(`[seed] honest DB=${cfg.dbName} scenarios=${plan.scenarioPlans.length} cases=${plan.cases.length} lifecycle_fixture_cases=2 users=${S.ALL_USERS.length}`);
  console.log(`[seed] manifest=${path.relative(REPO_ROOT, manifest)}`);
  console.log(`[seed] env=${path.relative(REPO_ROOT, envFile)}`);
  if (verification) {
    console.log(`[seed] verify total=${verification.total} pass=${verification.pass} fail=${verification.fail}`);
    if (verification.fail > 0) throw new Error(`Verification failed: ${verification.fail} check(s)`);
  }
}

async function seedInvalidDatabase(cfg, opts) {
  if (!opts.iUnderstand) {
    throw new Error('S18 needs --i-understand-contract-violation; it is a deliberate contract violation.');
  }
  if (!opts.bootstrap || !opts.reset) {
    throw new SInvalidModeError();
  }
  await createDatabase(cfg, { drop: true });
  if (opts.migrate) runMigrations(cfg);
  const client = await connect(targetClient(cfg));
  try {
    await resetBusinessTables(client);
    await ensureRlsRole(client);
    await ensurePermissions(client);
    await ensureUsers(client, cfg, [S.ADMIN_USER, S.PROVIDER_USER, S.STRANGER_USER, S.scenarioUser('S18-plans-invalid')]);
    await ensureServiceType(client);
    await setInvalidPlans(client);
  } finally {
    await client.end();
  }
  const verification = opts.verify ? await verifyDatabase(cfg) : null;
  const manifest = writeManifest(cfg, null, verification, true);
  console.log(`[seed] INVALID DB=${cfg.dbName} active_plans=3 price=null duration=null`);
  console.log(`[seed] manifest=${path.relative(REPO_ROOT, manifest)}`);
  if (verification) {
    console.log(`[seed] verify total=${verification.total} pass=${verification.pass} fail=${verification.fail}`);
    if (verification.fail > 0) throw new Error(`Verification failed: ${verification.fail} check(s)`);
  }
}

class SInvalidModeError extends Error {
  constructor() {
    super('Invalid S18 DB requires --bootstrap --reset together with --i-understand-contract-violation.');
  }
}

async function main() {
  const opts = parseArgs();
  if (opts.help) {
    usage();
    return;
  }
  if (opts.list) {
    for (const row of S.scenarioCatalogue()) {
      console.log(`${row.id.padEnd(24)} seedable=${String(row.seedable).padEnd(10)} violation=${row.contractViolation} cases=${row.caseCount} :: ${row.title_fa}`);
    }
    return;
  }
  assertNotProduction('consultation commerce DB seed');
  const cfg = getConfig({
    ...opts.overrides,
    invalidDb: opts.invalidDb,
    dbName: opts.overrides.dbName ?? (opts.invalidDb ? S.INVALID_DB_NAME : undefined),
  });
  assertSafeDbConfig(cfg);

  if (opts.cleanup || opts.cleanupAll) {
    if (!opts.yes) throw new Error('Cleanup requires --yes (destructive DROP DATABASE).');
    await dropDatabase(cfg, cfg.dbName);
    console.log(`[seed] dropped ${cfg.dbName}`);
    if (opts.cleanupAll) {
      await dropDatabase(cfg, S.INVALID_DB_NAME);
      console.log(`[seed] dropped ${S.INVALID_DB_NAME}`);
    }
    return;
  }
  if (opts.verifyOnly) {
    const result = await verifyDatabase(cfg);
    console.log(`[verify] database=${result.database} total=${result.total} pass=${result.pass} fail=${result.fail}`);
    if (result.fail > 0) process.exitCode = 1;
    return;
  }
  if (cfg.invalidDb) {
    await seedInvalidDatabase(cfg, opts);
    return;
  }
  await seedHonestDatabase(cfg, opts);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(`[seed] FAILED: ${error.message}`);
    process.exitCode = 1;
  });
}
