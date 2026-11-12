/**
 * Verification for the REAL PostgreSQL consultation-commerce QA seed.
 *
 * Run after `npm run seed:consultation-commerce -- --bootstrap --reset`, or
 * standalone with `npm run qa:consultation-db:verify`.
 *
 * It does not weaken RLS. Actor-isolation checks use a NOLOGIN NOBYPASSRLS
 * role via `SET LOCAL ROLE`, exactly like the independent runtime gate.
 */

import path from 'node:path';
import { pathToFileURL } from 'node:url';
import pg from 'pg';

import { assertNotProduction, loadDotEnv, REPO_ROOT } from './lib.mjs';
import * as S from './consultation-commerce-db-state.mjs';

const { Client } = pg;

export function getVerifyConfig(overrides = {}) {
  const dot = loadDotEnv();
  return {
    host: overrides.host ?? process.env.QA_DB_HOST ?? dot.DB_HOST ?? '127.0.0.1',
    port: Number(overrides.port ?? process.env.QA_DB_PORT ?? dot.DB_PORT ?? 5432),
    user: overrides.user ?? process.env.QA_DB_USERNAME ?? dot.DB_USERNAME ?? 'postgres',
    password: overrides.password ?? process.env.QA_DB_PASSWORD ?? dot.DB_PASSWORD ?? '',
    dbName: overrides.dbName ?? process.env.QA_DB_NAME ?? S.DEFAULT_DB_NAME,
    invalidDb: Boolean(overrides.invalidDb),
  };
}

export function assertSafeConfig(cfg) {
  assertNotProduction('consultation commerce DB verification');
  const host = String(cfg.host).trim().toLowerCase();
  if (!['127.0.0.1', 'localhost', '::1'].includes(host)) {
    throw new Error(`REFUSING non-loopback host: ${cfg.host}`);
  }
  if (!/^yara_consultation_qa(?:_[a-z0-9_]+)?$/.test(cfg.dbName)) {
    throw new Error(`REFUSING unsafe DB name: ${cfg.dbName}`);
  }
  if (/prod|stage|release|live/i.test(cfg.dbName)) {
    throw new Error(`REFUSING release-like DB name: ${cfg.dbName}`);
  }
}

function clientFor(cfg, database = cfg.dbName) {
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

function createReporter() {
  const checks = [];
  let pass = 0;
  let fail = 0;
  const record = (id, name, expected, actual, ok, evidence = null) => {
    checks.push({ id, name, expected, actual, verdict: ok ? 'PASS' : 'FAIL', evidence });
    if (ok) pass += 1;
    else fail += 1;
    console.log(`[${ok ? 'PASS' : 'FAIL'}] ${id} ${name} :: expected=${expected} actual=${actual}`);
    if (!ok && evidence) console.log(`        evidence=${JSON.stringify(evidence).slice(0, 400)}`);
  };
  return {
    checks,
    record,
    eq(id, name, expected, actual, evidence = null) {
      const ok = JSON.stringify(expected) === JSON.stringify(actual);
      record(id, name, JSON.stringify(expected), JSON.stringify(actual), ok, evidence);
    },
    true(id, name, condition, evidence = null) {
      record(id, name, 'true', String(Boolean(condition)), Boolean(condition), evidence);
    },
    summary() {
      return { total: checks.length, pass, fail };
    },
  };
}

function collectKeys(value, out = []) {
  if (Array.isArray(value)) {
    for (const item of value) collectKeys(item, out);
  } else if (value && typeof value === 'object') {
    for (const [key, nested] of Object.entries(value)) {
      out.push(key);
      collectKeys(nested, out);
    }
  }
  return out;
}

async function scalar(client, sql, params = []) {
  const res = await client.query(sql, params);
  return res.rows[0]?.value ?? null;
}

async function count(client, sql, params = []) {
  const value = await scalar(client, sql, params);
  return Number(value ?? 0);
}

async function withRlsContext(client, context, work) {
  await client.query('BEGIN');
  try {
    await client.query(`SET LOCAL ROLE "${S.RLS_ROLE}"`);
    await client.query(
      `SELECT set_config('app.user_id', $1, true),
              set_config('app.rls_actor_role', $2, true),
              set_config('app.rls_permissions', $3, true),
              set_config('app.rls_service', $4, true)`,
      [
        context.userId ?? '',
        context.role ?? '',
        context.permissions ?? '',
        context.service ?? '',
      ],
    );
    const result = await work();
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}

async function rlsSelect(client, context, sql, params = []) {
  return withRlsContext(client, context, () => scalar(client, sql, params));
}

async function verifyHonest(client, cfg, report) {
  const s02 = S.scenarioUser('S02-full');
  const s03 = S.scenarioUser('S03-pro-active');
  const s04 = S.scenarioUser('S04-no-funds');
  const s05 = S.scenarioUser('S05-cash-rich');
  const s06 = S.scenarioUser('S06-compensatory');
  const s07 = S.scenarioUser('S07-terminal');
  const s12 = S.scenarioUser('S12-conflict');
  const s15 = S.scenarioUser('S15-deep-link');
  const s16 = S.scenarioUser('S16-case-draft');
  const stranger = S.STRANGER_USER;

  const migrationCount = await count(
    client,
    'SELECT count(*)::int AS value FROM typeorm_migrations',
  );
  report.true(
    'DB-001',
    'migrations applied (baseline plus additive Phase1 migrations)',
    migrationCount >= 77,
    { migrationCount },
  );
  report.eq(
    'DB-002',
    'QA account count',
    S.ALL_USERS.length,
    await count(client, `SELECT count(*)::int AS value FROM auth.users WHERE email LIKE '%@${S.QA_EMAIL_DOMAIN}'`),
  );
  report.eq(
    'DB-003',
    'patient profile count',
    S.SCENARIOS.length + 2,
    await count(client, `SELECT count(*)::int AS value FROM user_profiles.patients p JOIN auth.users u ON u.user_id=p.user_id WHERE u.email LIKE '%@${S.QA_EMAIL_DOMAIN}' AND u.role='patient'`),
  );
  report.eq(
    'DB-004',
    'pharmacist profile count',
    S.ALL_USERS.filter((user) => user.role === 'pharmacist').length,
    await count(client, `SELECT count(*)::int AS value FROM user_profiles.pharmacists`),
  );
  report.eq(
    'DB-005',
    'provider profile count',
    S.ALL_USERS.filter((user) => user.role === 'pharmacist').length,
    await count(client, `SELECT count(*)::int AS value FROM pharmacist_services.provider_profiles`),
  );

  const permissionRes = await client.query(
    `SELECT p.code, coalesce(string_agg(rp.role, ',' ORDER BY rp.role), '') AS roles
       FROM auth.permissions p
       LEFT JOIN auth.role_permissions rp ON rp.permission_id=p.permission_id
      WHERE p.code IN ('consultation.commerce.manage','consultation.finance.manage')
      GROUP BY p.code ORDER BY p.code`,
  );
  report.eq(
    'DB-006',
    'commerce admin permissions granted to admin/super_admin',
    [
      { code: 'consultation.commerce.manage', roles: 'admin,super_admin' },
      { code: 'consultation.finance.manage', roles: 'admin,super_admin' },
    ],
    permissionRes.rows,
  );

  const roleRes = await client.query(
    `SELECT rolcanlogin, rolbypassrls FROM pg_roles WHERE rolname=$1`,
    [S.RLS_ROLE],
  );
  report.eq(
    'DB-007',
    'RLS verification role is NOLOGIN + NOBYPASSRLS',
    [{ rolcanlogin: false, rolbypassrls: false }],
    roleRes.rows,
  );
  report.eq(
    'DB-008',
    'FORCE RLS commerce tables',
    20,
    await count(client, `SELECT count(*)::int AS value FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='consultation_commerce' AND c.relkind='r' AND c.relforcerowsecurity`),
  );
  report.eq(
    'DB-008b',
    'FORCE RLS lifecycle tables',
    10,
    await count(client, `SELECT count(*)::int AS value FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='consultation_lifecycle' AND c.relkind='r' AND c.relforcerowsecurity`),
  );

  const policyRes = await client.query(
    `SELECT key, version, active, config, config_hash FROM consultation_commerce.commerce_policies ORDER BY key, version`,
  );
  report.eq(
    'DB-009',
    'commerce policy count (v1 history + v2 active)',
    S.COMMERCE_POLICY_KEYS.length * 2,
    policyRes.rowCount,
  );
  const policyMismatch = [];
  for (const row of policyRes.rows) {
    const version = Number(row.version);
    const expected = version === 2
      ? S.CONVERGED_DEFAULTS[row.key]
      : S.FROZEN_DEFAULTS[row.key];
    const expectedActive = version === 2;
    if (!expected || ![1, 2].includes(version) || row.active !== expectedActive) {
      policyMismatch.push({ key: row.key, version, reason: 'version_or_active' });
      continue;
    }
    if (S.stableStringify(row.config) !== S.stableStringify(expected)) {
      policyMismatch.push({ key: row.key, version, reason: 'config' });
    }
    if (row.config_hash !== S.hashConfig(expected)) {
      policyMismatch.push({ key: row.key, version, reason: 'config_hash' });
    }
  }
  report.eq('DB-010', 'v1 frozen history + v2 active policies + hashes', [], policyMismatch);

  const lifecyclePolicyRes = await client.query(
    `SELECT config, config_hash, active FROM consultation_lifecycle.lifecycle_policies WHERE key='lifecycle' AND version=1`,
  );
  const lifecyclePolicy = lifecyclePolicyRes.rows[0];
  report.true(
    'DB-010b',
    'active consolidated lifecycle policy + hash',
    lifecyclePolicyRes.rowCount === 1 &&
      lifecyclePolicy.active === true &&
      S.stableStringify(lifecyclePolicy.config) === S.stableStringify(S.LIFECYCLE_DEFAULTS) &&
      lifecyclePolicy.config_hash === S.hashConfig(S.LIFECYCLE_DEFAULTS),
    {
      rows: lifecyclePolicyRes.rowCount,
      active: lifecyclePolicy?.active ?? null,
      hash_ok: lifecyclePolicy?.config_hash === S.hashConfig(S.LIFECYCLE_DEFAULTS),
    },
  );

  const doctorTypeRes = await client.query(
    `SELECT active, approval_status FROM service_case.service_types WHERE key='doctor_consultation'`,
  );
  report.eq(
    'DB-010c',
    'doctor service type is structure-ready but inactive',
    [{ active: false, approval_status: 'awaiting_product_approval' }],
    doctorTypeRes.rows,
  );

  const lifecycleColumns = await count(
    client,
    `SELECT count(*)::int AS value FROM information_schema.columns
      WHERE table_schema='service_case' AND table_name='service_cases'
        AND column_name IN (
          'chat_started_at','chat_expires_at','closed_at','close_reason_code',
          'close_reason_note','end_requested_at','end_requested_by',
          'end_confirmed_at','appeal_deadline_at','access_expires_at',
          'response_cycle_started_at','response_cycle_due_at',
          'last_patient_message_at','last_provider_response_at',
          'acceptance_expired_at','auto_closed')`,
  );
  report.eq('DB-010d', 'additive lifecycle columns on service_cases', 16, lifecycleColumns);
  report.eq(
    'DB-011',
    'no policy-change history was fabricated',
    0,
    await count(client, `SELECT count(*)::int AS value FROM consultation_commerce.commerce_policy_changes`),
  );

  const planRes = await client.query(
    `SELECT key, quota_per_period, price_minor, duration_days, currency, active, version, approval_status
       FROM consultation_commerce.pro_plans ORDER BY quota_per_period`,
  );
  const plans = planRes.rows.map((row) => ({
    key: row.key,
    quota_per_period: Number(row.quota_per_period),
    price_minor: row.price_minor,
    duration_days: row.duration_days,
    currency: row.currency,
    active: row.active,
    version: Number(row.version),
    approval_status: row.approval_status,
  }));
  report.eq(
    'DB-012',
    'three inactive priceless Pro plans',
    [8, 15, 20].map((quota) => ({
      key: `pro_${quota}`,
      quota_per_period: quota,
      price_minor: null,
      duration_days: null,
      currency: 'IRR',
      active: false,
      version: 1,
      approval_status: 'awaiting_product_approval',
    })),
    plans,
  );
  report.eq(
    'DB-013',
    'no active Pro plan in honest DB',
    0,
    await count(client, `SELECT count(*)::int AS value FROM consultation_commerce.pro_plans WHERE active=true`),
  );

  const serviceTypeRes = await client.query(
    `SELECT service_type_id, domain, key, version, active, approval_status, validation_status
       FROM service_case.service_types
      WHERE domain=$1 AND key=$2 AND active=true`,
    [S.CATALOG.domain, S.CATALOG.serviceTypeKey],
  );
  report.eq(
    'DB-014',
    'one active pharmacist text-consultation service type',
    [{
      domain: S.CATALOG.domain,
      key: S.CATALOG.serviceTypeKey,
      version: 1,
      active: true,
      approval_status: 'engineering_validated',
      validation_status: 'validated',
    }],
    serviceTypeRes.rows.map(({ service_type_id: _id, ...rest }) => rest),
  );
  const serviceTypeId = serviceTypeRes.rows[0]?.service_type_id;
  report.true('DB-015', 'service type id resolved', Boolean(serviceTypeId));

  const pricingRes = await client.query(
    `SELECT amount_minor::text, currency, commission_bps, provider_share_minor::text, platform_share_minor::text, active, version, approval_status, validation_status
       FROM service_case.pricing_configs WHERE service_type_id=$1::uuid`,
    [serviceTypeId],
  );
  report.eq(
    'DB-016',
    'active pricing config with undecided provider/platform share',
    [{
      amount_minor: '500000',
      currency: 'IRR',
      commission_bps: 3000,
      provider_share_minor: null,
      platform_share_minor: null,
      active: true,
      version: 1,
      approval_status: 'engineering_validated',
      validation_status: 'validated',
    }],
    pricingRes.rows,
  );
  report.eq(
    'DB-017',
    'deterministic QA catalog rows exist but are NOT product-approved',
    { topics: 5, intents: 2, activeTopics: 0, activeIntents: 0, approved: 0 },
    {
      topics: await count(client, `SELECT count(*)::int AS value FROM service_case.service_topics`),
      intents: await count(client, `SELECT count(*)::int AS value FROM service_case.service_intents`),
      activeTopics: await count(client, `SELECT count(*)::int AS value FROM service_case.service_topics WHERE active=true`),
      activeIntents: await count(client, `SELECT count(*)::int AS value FROM service_case.service_intents WHERE active=true`),
      approved: await count(client, `SELECT count(*)::int AS value FROM service_case.service_topics WHERE approval_status='product_approved'`),
    },
  );
  report.true(
    'DB-018-sla_policies',
    'owner-decided numeric SLA policy is installed (absence is NOT pass)',
    (await count(client, `SELECT count(*)::int AS value FROM service_case.sla_policies WHERE active=true`)) >= 1,
  );
  report.true(
    'DB-018-service_policies',
    'safety + assignment policies are installed and active',
    (await count(client, `SELECT count(*)::int AS value FROM service_case.service_policies WHERE active=true AND key IN ('safety','assignment')`)) >= 2,
  );
  report.eq(
    'DB-018-case_form_schemas',
    'no invented form schemas',
    0,
    await count(client, `SELECT count(*)::int AS value FROM service_case.case_form_schemas`),
  );
  report.true(
    'DB-019-integrations',
    'external providers are explicitly BLOCKED, never silently active',
    (await count(client, `SELECT count(*)::int AS value FROM consultation_lifecycle.integrations WHERE status='blocked'`)) >= 10,
  );
  report.eq(
    'DB-019-templates',
    'no unapproved notification template is seeded',
    0,
    await count(client, `SELECT count(*)::int AS value FROM consultation_lifecycle.notification_templates`),
  );
  report.eq(
    'DB-019-pending-notices',
    'no fabricated lifecycle notice is seeded',
    0,
    await count(client, `SELECT count(*)::int AS value FROM consultation_lifecycle.lifecycle_notices`),
  );
  report.eq(
    'DB-019-wallet-holds',
    'no real hold/reserve is created before owner approval',
    0,
    await count(client, `SELECT count(*)::int AS value FROM consultation_commerce.wallet_holds WHERE amount_minor > 0`),
  );

  const emptyServiceTables = [
    'payments',
    'refunds',
    'outbox_events',
    'financial_events',
    'gateway_callbacks',
    'financial_reconciliation_runs',
    'attachment_scan_events',
    'attachment_scan_jobs',
    'case_consent_events',
    'outbox_delivery_attempts',
    'operational_metric_counters',
    'capability_denials',
    'case_consents',
    'case_timeline',
    'workflow_transitions',
    'case_answers',
    'case_referrals',
    'case_feedback',
  ];
  for (const table of emptyServiceTables) {
    report.eq(
      `DB-019-${table}`,
      `no fabricated ${table}`,
      0,
      await count(client, `SELECT count(*)::int AS value FROM service_case.${table}`),
    );
  }
  report.eq(
    'DB-019-lifecycle_notices',
    'no fabricated lifecycle notices',
    0,
    await count(client, `SELECT count(*)::int AS value FROM ${'consultation_lifecycle'}.lifecycle_notices`),
  );
  report.eq(
    'DB-020',
    'no fabricated notifications',
    0,
    await count(client, `SELECT count(*)::int AS value FROM notification.notifications`),
  );

  const emptyCommerceTables = [
    'consultation_refunds',
    'medical_file_grants',
    'trial_allocations',
    'quota_consumptions',
  ];
  for (const table of emptyCommerceTables) {
    report.eq(
      `DB-021-${table}`,
      `no fabricated ${table}`,
      0,
      await count(client, `SELECT count(*)::int AS value FROM consultation_commerce.${table}`),
    );
  }

  report.eq(
    'DB-022',
    'user wallets / free-trial quotas',
    { wallets: S.SCENARIOS.length + 1, quotas: S.SCENARIOS.length + 1 },
    {
      wallets: await count(client, `SELECT count(*)::int AS value FROM consultation_commerce.user_wallets`),
      quotas: await count(client, `SELECT count(*)::int AS value FROM consultation_commerce.free_trial_quotas`),
    },
  );

  const expectedLedgerEntries = S.SCENARIOS.reduce((sum, scenario) => {
    const st = scenario.state;
    return sum + (st.wallet.cash_minor > 0 ? 1 : 0) + (st.wallet.compensatory_minor > 0 ? 1 : 0);
  }, 0);
  report.eq(
    'DB-023',
    'wallet ledger matches initial balances only',
    expectedLedgerEntries,
    await count(client, `SELECT count(*)::int AS value FROM consultation_commerce.wallet_ledger_entries`),
  );
  report.eq(
    'DB-024',
    'no gateway_payment ledger rows',
    0,
    await count(client, `SELECT count(*)::int AS value FROM consultation_commerce.wallet_ledger_entries WHERE reference_type='gateway_payment'`),
  );

  report.eq(
    'DB-025',
    'S02 has all 12 case statuses',
    [...S.FROZEN.CASE_STATUSES].sort((a, b) => a.localeCompare(b)).map((status) => ({ status, count: 1 })),
    (
      await client.query(
        `SELECT status, count(*)::int AS count FROM service_case.service_cases WHERE owner_user_id=$1::uuid GROUP BY status ORDER BY status`,
        [s02.user_id],
      )
    ).rows.map((row) => ({ status: row.status, count: Number(row.count) })).sort((a, b) => a.status.localeCompare(b.status)),
  );
  report.eq(
    'DB-026',
    'S02 entitlements',
    { cash_minor: '1500000', compensatory_minor: '500000', free_trial: 1, pro_quota: 0, wiped: false },
    await (async () => {
      const wallet = (
        await client.query(`SELECT cash_minor::text, compensatory_minor::text FROM consultation_commerce.user_wallets WHERE user_id=$1::uuid`, [s02.user_id])
      ).rows[0];
      const quota = (
        await client.query(`SELECT remaining_count, wiped_by_pro FROM consultation_commerce.free_trial_quotas WHERE user_id=$1::uuid`, [s02.user_id])
      ).rows[0];
      const pro = await count(client, `SELECT coalesce(sum(quota_total-quota_used),0)::int AS value FROM consultation_commerce.user_subscriptions WHERE user_id=$1::uuid AND status='active' AND ends_at > now()`, [s02.user_id]);
      return {
        cash_minor: wallet?.cash_minor,
        compensatory_minor: wallet?.compensatory_minor,
        free_trial: Number(quota?.remaining_count),
        pro_quota: pro,
        wiped: Boolean(quota?.wiped_by_pro),
      };
    })(),
  );

  report.eq(
    'DB-027',
    'S03 Pro quota sentinel without active plan',
    { remaining_quota: 8, wiped: true, active_plans: 0, price: null, duration: null },
    {
      remaining_quota: await count(client, `SELECT coalesce(sum(quota_total-quota_used),0)::int AS value FROM consultation_commerce.user_subscriptions WHERE user_id=$1::uuid AND status='active' AND ends_at > now()`, [s03.user_id]),
      wiped: Boolean((await scalar(client, `SELECT wiped_by_pro AS value FROM consultation_commerce.free_trial_quotas WHERE user_id=$1::uuid`, [s03.user_id]))),
      active_plans: await count(client, `SELECT count(*)::int AS value FROM consultation_commerce.pro_plans WHERE active=true`),
      price: await scalar(client, `SELECT price_minor AS value FROM consultation_commerce.pro_plans WHERE key='pro_8' AND version=1`),
      duration: await scalar(client, `SELECT duration_days AS value FROM consultation_commerce.pro_plans WHERE key='pro_8' AND version=1`),
    },
  );
  report.eq(
    'DB-028',
    'S03 ends_at is only a QA sentinel',
    [{ plan_key: 'pro_8', qa_only: true, price_minor: null, duration_days: null, owner_decision_pending: true }],
    (
      await client.query(
        `SELECT plan_key,
                (plan_snapshot->>'qa_only')::boolean AS qa_only,
                (plan_snapshot->>'price_minor')::text AS price_minor,
                (plan_snapshot->>'duration_days')::text AS duration_days,
                (plan_snapshot->>'owner_decision_pending')::boolean AS owner_decision_pending
           FROM consultation_commerce.user_subscriptions WHERE user_id=$1::uuid`,
        [s03.user_id],
      )
    ).rows.map((row) => ({ ...row, price_minor: row.price_minor === 'null' ? null : row.price_minor, duration_days: row.duration_days === 'null' ? null : row.duration_days })),
  );

  report.eq(
    'DB-029',
    'S04 all four payment balances are zero',
    { cash_minor: '0', compensatory_minor: '0', free_trial: 0, pro_quota: 0 },
    {
      cash_minor: await scalar(client, `SELECT cash_minor::text AS value FROM consultation_commerce.user_wallets WHERE user_id=$1::uuid`, [s04.user_id]),
      compensatory_minor: await scalar(client, `SELECT compensatory_minor::text AS value FROM consultation_commerce.user_wallets WHERE user_id=$1::uuid`, [s04.user_id]),
      free_trial: Number(await scalar(client, `SELECT remaining_count AS value FROM consultation_commerce.free_trial_quotas WHERE user_id=$1::uuid`, [s04.user_id])),
      pro_quota: await count(client, `SELECT coalesce(sum(quota_total-quota_used),0)::int AS value FROM consultation_commerce.user_subscriptions WHERE user_id=$1::uuid AND status='active' AND ends_at > now()`, [s04.user_id]),
    },
  );
  report.eq(
    'DB-030',
    'S05 cash balance',
    '5000000',
    await scalar(client, `SELECT cash_minor::text AS value FROM consultation_commerce.user_wallets WHERE user_id=$1::uuid`, [s05.user_id]),
  );
  report.eq(
    'DB-031',
    'S06 compensatory balance',
    '2000000',
    await scalar(client, `SELECT compensatory_minor::text AS value FROM consultation_commerce.user_wallets WHERE user_id=$1::uuid`, [s06.user_id]),
  );
  report.eq(
    'DB-032',
    'S07 terminal case exists with no viewer grant',
    { completed: 1, grants: 0 },
    {
      completed: await count(client, `SELECT count(*)::int AS value FROM service_case.service_cases WHERE case_id=$1::uuid AND owner_user_id=$2::uuid AND status='completed'`, [S.QA_CASE_IDS.completed, s07.user_id]),
      grants: await count(client, `SELECT count(*)::int AS value FROM consultation_commerce.medical_file_grants`),
    },
  );
  report.eq(
    'DB-033',
    'S12 duplicate free-trial order exists',
    { orders: 1, status: 'entitlement_consumed', method: 'free_trial', amount: '0' },
    {
      orders: await count(client, `SELECT count(*)::int AS value FROM consultation_commerce.consultation_orders WHERE case_id=$1::uuid`, [S.QA_CASE_IDS.duplicateOrder]),
      status: await scalar(client, `SELECT status AS value FROM consultation_commerce.consultation_orders WHERE case_id=$1::uuid`, [S.QA_CASE_IDS.duplicateOrder]),
      method: await scalar(client, `SELECT method AS value FROM consultation_commerce.consultation_orders WHERE case_id=$1::uuid`, [S.QA_CASE_IDS.duplicateOrder]),
      amount: await scalar(client, `SELECT amount_minor::text AS value FROM consultation_commerce.consultation_orders WHERE case_id=$1::uuid`, [S.QA_CASE_IDS.duplicateOrder]),
    },
  );
  report.eq(
    'DB-034',
    'exactly two trial consumptions',
    2,
    await count(client, `SELECT count(*)::int AS value FROM consultation_commerce.trial_consumptions`),
  );
  report.eq(
    'DB-035',
    'S15 stable deep-link case id',
    1,
    await count(client, `SELECT count(*)::int AS value FROM service_case.service_cases WHERE case_id=$1::uuid AND owner_user_id=$2::uuid`, [S.QA_CASE_IDS.deepLink, s15.user_id]),
  );
  report.eq(
    'DB-036',
    'S16 stable draft case id',
    1,
    await count(client, `SELECT count(*)::int AS value FROM service_case.service_cases WHERE case_id=$1::uuid AND owner_user_id=$2::uuid AND status='draft'`, [S.QA_CASE_IDS.draft, s16.user_id]),
  );
  report.eq(
    'DB-037',
    'S11 not-found id is genuinely absent',
    0,
    await count(client, `SELECT count(*)::int AS value FROM service_case.service_cases WHERE case_id=$1::uuid`, [S.QA_CASE_IDS.notFound]),
  );
  const foreignCaseId = S.caseIdFor('S02-full', 'in_consultation');
  report.eq(
    'DB-038',
    'S08 foreign case exists but is not owned by stranger',
    { exists: 1, owned: 0 },
    {
      exists: await count(client, `SELECT count(*)::int AS value FROM service_case.service_cases WHERE case_id=$1::uuid`, [foreignCaseId]),
      owned: await count(client, `SELECT count(*)::int AS value FROM service_case.service_cases WHERE case_id=$1::uuid AND owner_user_id=$2::uuid`, [foreignCaseId, stranger.user_id]),
    },
  );

  report.eq(
    'DB-039',
    'attachments are never clean',
    { total_gt_zero: true, clean: 0, released: 0 },
    {
      total_gt_zero: (await count(client, `SELECT count(*)::int AS value FROM service_case.attachments`)) > 0,
      clean: await count(client, `SELECT count(*)::int AS value FROM service_case.attachments WHERE scan_state='clean' OR scan_status='clean'`),
      released: await count(client, `SELECT count(*)::int AS value FROM service_case.attachments WHERE released_at IS NOT NULL`),
    },
  );
  report.eq(
    'DB-040',
    'messages and questions are encrypted, never plaintext QA text',
    { plaintext_messages: 0, plaintext_questions: 0, empty_contents: 0 },
    {
      plaintext_messages: await count(client, `SELECT count(*)::int AS value FROM service_case.messages WHERE content_encrypted = ANY($1::text[])`, [Object.values(S.QA_TEXT)]),
      plaintext_questions: await count(client, `SELECT count(*)::int AS value FROM service_case.service_cases WHERE question_encrypted = ANY($1::text[])`, [Object.values(S.QA_TEXT)]),
      empty_contents: await count(client, `SELECT count(*)::int AS value FROM service_case.messages WHERE content_encrypted IS NULL OR content_encrypted=''`),
    },
  );
  const snapshotRes = await client.query(
    `SELECT catalog_snapshot, policy_snapshot FROM service_case.service_cases LIMIT 1`,
  );
  const snapshotKeys = [
    ...collectKeys(snapshotRes.rows[0]?.catalog_snapshot ?? {}),
    ...collectKeys(snapshotRes.rows[0]?.policy_snapshot ?? {}),
  ];
  const forbiddenSnapshotKeys = [
    'notice_text_fa',
    'consent_legal_text',
    'sla',
    'acceptance_due_minutes',
    'first_response_due_minutes',
    'final_answer_due_minutes',
    'patient_reply_due_minutes',
    'warning_minutes',
  ];
  report.true(
    'DB-041',
    'snapshots carry no invented SLA / legal text',
    !forbiddenSnapshotKeys.some((key) => snapshotKeys.includes(key)),
    { forbiddenSnapshotKeys, found: forbiddenSnapshotKeys.filter((key) => snapshotKeys.includes(key)) },
  );
  const openDecisions = await client.query(
    `SELECT policy_snapshot->'open_decisions' AS keys FROM service_case.service_cases WHERE policy_snapshot ? 'open_decisions' LIMIT 1`,
  );
  report.eq(
    'DB-042',
    'exactly the 27 owner-open keys in the case snapshot',
    [...S.OPEN_DECISION_KEYS],
    openDecisions.rows[0]?.keys ?? [],
  );

  report.eq(
    'DB-043',
    'provider finance / ops rows are deterministic QA rows',
    { wallets: 1, earnings: 1, runs: 1, incidents: 1, actions: 1, logs: 1 },
    {
      wallets: await count(client, `SELECT count(*)::int AS value FROM consultation_commerce.provider_wallets`),
      earnings: await count(client, `SELECT count(*)::int AS value FROM consultation_commerce.provider_earnings`),
      runs: await count(client, `SELECT count(*)::int AS value FROM consultation_commerce.settlement_runs`),
      incidents: await count(client, `SELECT count(*)::int AS value FROM consultation_commerce.operations_incidents`),
      actions: await count(client, `SELECT count(*)::int AS value FROM consultation_commerce.incident_actions`),
      logs: await count(client, `SELECT count(*)::int AS value FROM consultation_commerce.admin_action_logs`),
    },
  );
  report.eq(
    'DB-044',
    'provider earning equals the frozen provider share',
    '350000',
    await scalar(client, `SELECT amount_minor::text AS value FROM consultation_commerce.provider_earnings LIMIT 1`),
  );
  report.eq(
    'DB-045',
    'settlement reserve equals the frozen reserve',
    '1000000',
    await scalar(client, `SELECT reserved_minor::text AS value FROM consultation_commerce.settlement_runs LIMIT 1`),
  );
  report.eq(
    'DB-046',
    'doctor / safety / files policies stay fail-closed',
    {
      doctor_enabled: false,
      doctor_fee: null,
      notice_text_fa: null,
      viewer_ttl_seconds: null,
      automatic_refunds: false,
      scan_clean_rows: 0,
    },
    {
      doctor_enabled: Boolean((await scalar(client, `SELECT (config->>'enabled')::boolean AS value FROM consultation_commerce.commerce_policies WHERE key='doctor'`))),
      doctor_fee: await scalar(client, `SELECT config->>'fee_minor' AS value FROM consultation_commerce.commerce_policies WHERE key='doctor'`),
      notice_text_fa: await scalar(client, `SELECT config->>'notice_text_fa' AS value FROM consultation_commerce.commerce_policies WHERE key='safety'`),
      viewer_ttl_seconds: await scalar(client, `SELECT config->>'viewer_ttl_seconds' AS value FROM consultation_commerce.commerce_policies WHERE key='files'`),
      automatic_refunds: Boolean((await scalar(client, `SELECT (config->>'automatic_refunds_enabled')::boolean AS value FROM consultation_commerce.commerce_policies WHERE key='refund'`))),
      scan_clean_rows: await count(client, `SELECT count(*)::int AS value FROM service_case.attachments WHERE scan_state='clean'`),
    },
  );

  // RLS isolation: role is NOBYPASSRLS; superuser bypass is never counted as a pass.
  const ownWallets = await rlsSelect(
    client,
    { userId: s02.user_id },
    `SELECT count(*)::int AS value FROM consultation_commerce.user_wallets WHERE user_id=$1::uuid`,
    [s02.user_id],
  );
  report.eq('RLS-001', 'owner sees own wallet under NOBYPASSRLS', 1, Number(ownWallets));
  const foreignWallets = await rlsSelect(
    client,
    { userId: stranger.user_id },
    `SELECT count(*)::int AS value FROM consultation_commerce.user_wallets WHERE user_id=$1::uuid`,
    [s02.user_id],
  );
  report.eq('RLS-002', 'stranger cannot see S02 wallet', 0, Number(foreignWallets));
  const emptyActor = await rlsSelect(
    client,
    {},
    `SELECT count(*)::int AS value FROM consultation_commerce.user_wallets`,
  );
  report.eq('RLS-003', 'empty actor sees zero owner-only wallets', 0, Number(emptyActor));
  const ownCases = await rlsSelect(
    client,
    { userId: s02.user_id },
    `SELECT count(*)::int AS value FROM service_case.service_cases WHERE owner_user_id=$1::uuid`,
    [s02.user_id],
  );
  report.eq('RLS-004', 'owner sees all 12 own cases', 12, Number(ownCases));
  const strangerCases = await rlsSelect(
    client,
    { userId: stranger.user_id },
    `SELECT count(*)::int AS value FROM service_case.service_cases WHERE owner_user_id=$1::uuid`,
    [s02.user_id],
  );
  report.eq('RLS-005', 'stranger sees zero S02 cases', 0, Number(strangerCases));
  const opsWallets = await rlsSelect(
    client,
    { service: 'consultation-commerce-ops' },
    `SELECT count(*)::int AS value FROM consultation_commerce.user_wallets`,
  );
  report.eq('RLS-006', 'named commerce ops context sees all wallets', S.SCENARIOS.length + 1, Number(opsWallets));
  const adminLogs = await rlsSelect(
    client,
    {
      userId: S.ADMIN_USER.user_id,
      role: 'admin',
      permissions: 'consultation.commerce.manage',
    },
    `SELECT count(*)::int AS value FROM consultation_commerce.admin_action_logs`,
  );
  report.eq('RLS-007', 'admin with live permission sees admin logs', 1, Number(adminLogs));

  let writeDenied = false;
  let writeErrorCode = null;
  const writeClient = clientFor(cfg);
  await writeClient.connect();
  try {
    await writeClient.query('BEGIN');
    await writeClient.query(`SET LOCAL ROLE "${S.RLS_ROLE}"`);
    await writeClient.query(
      `SELECT set_config('app.user_id', $1, true),
              set_config('app.rls_actor_role', '', true),
              set_config('app.rls_permissions', '', true),
              set_config('app.rls_service', '', true)`,
      [s02.user_id],
    );
    try {
      await writeClient.query(
        `INSERT INTO consultation_commerce.user_wallets
           (wallet_id, user_id, cash_minor, compensatory_minor, currency, created_at)
         VALUES ($1::uuid, $2::uuid, 0, 0, 'IRR', now())`,
        [S.uuidFrom('rls-denied-write'), stranger.user_id],
      );
    } catch (error) {
      writeDenied = true;
      writeErrorCode = error.code ?? null;
    }
    await writeClient.query('ROLLBACK');
  } finally {
    await writeClient.end();
  }
  report.true(
    'RLS-008',
    'write for another user is denied by RLS',
    writeDenied && writeErrorCode === '42501',
    { writeDenied, writeErrorCode },
  );

  const lifecycleUser = S.QA_LIFECYCLE_USER;
  report.eq(
    'DB-047',
    'consolidated manual-test accounts exist (lifecycle patient, provider2, doctor)',
    3,
    await count(client, `SELECT count(*)::int AS value FROM auth.users WHERE email = ANY($1::text[])`, [
      [lifecycleUser.email, S.PROVIDER2_USER.email, S.DOCTOR_USER.email],
    ]),
  );
  report.eq(
    'DB-048',
    'lifecycle account has a zero wallet and two untouched free trials',
    { wallets: 1, quotas: 1, cash: 0, compensatory: 0, trial: 2 },
    {
      wallets: await count(client, `SELECT count(*)::int AS value FROM consultation_commerce.user_wallets WHERE user_id=$1::uuid`, [lifecycleUser.user_id]),
      quotas: await count(client, `SELECT count(*)::int AS value FROM consultation_commerce.free_trial_quotas WHERE user_id=$1::uuid`, [lifecycleUser.user_id]),
      cash: Number(await scalar(client, `SELECT cash_minor::int AS value FROM consultation_commerce.user_wallets WHERE user_id=$1::uuid`, [lifecycleUser.user_id])),
      compensatory: Number(await scalar(client, `SELECT compensatory_minor::int AS value FROM consultation_commerce.user_wallets WHERE user_id=$1::uuid`, [lifecycleUser.user_id])),
      trial: Number(await scalar(client, `SELECT remaining_count::int AS value FROM consultation_commerce.free_trial_quotas WHERE user_id=$1::uuid`, [lifecycleUser.user_id])),
    },
  );
  const queueCase = await client.query(
    `SELECT status, topic_id, intent_id, acceptance_due_at, assigned_provider_user_id
       FROM service_case.service_cases WHERE case_id=$1::uuid`,
    [S.QA_CASE_IDS.lifecycleQueue],
  );
  report.true(
    'DB-049',
    'lifecycle queue case is free-form, awaiting assignment and not expired',
    queueCase.rowCount === 1 &&
      queueCase.rows[0].status === 'awaiting_assignment' &&
      queueCase.rows[0].topic_id === null &&
      queueCase.rows[0].intent_id === null &&
      queueCase.rows[0].assigned_provider_user_id === null &&
      new Date(queueCase.rows[0].acceptance_due_at).getTime() > Date.now(),
    queueCase.rows[0] ?? null,
  );
  report.eq(
    'DB-050',
    'lifecycle pending order is real, uncharged and await acceptance',
    { orders: 1, status: 'pending_acceptance', method: 'free_trial', amount: 0 },
    {
      orders: await count(client, `SELECT count(*)::int AS value FROM consultation_commerce.consultation_orders WHERE case_id=$1::uuid`, [S.QA_CASE_IDS.lifecycleQueue]),
      status: await scalar(client, `SELECT status AS value FROM consultation_commerce.consultation_orders WHERE case_id=$1::uuid`, [S.QA_CASE_IDS.lifecycleQueue]),
      method: await scalar(client, `SELECT method AS value FROM consultation_commerce.consultation_orders WHERE case_id=$1::uuid`, [S.QA_CASE_IDS.lifecycleQueue]),
      amount: Number(await scalar(client, `SELECT amount_minor::int AS value FROM consultation_commerce.consultation_orders WHERE case_id=$1::uuid`, [S.QA_CASE_IDS.lifecycleQueue])),
    },
  );
  const endCase = await client.query(
    `SELECT status, assigned_provider_user_id FROM service_case.service_cases WHERE case_id=$1::uuid`,
    [S.QA_CASE_IDS.lifecycleEndRequest],
  );
  report.eq(
    'DB-051',
    'lifecycle end-request case and its pending provider end request',
    { cases: 1, status: 'in_consultation', assigned: S.PROVIDER_USER.user_id, end_requests: 1, end_status: 'pending' },
    {
      cases: endCase.rowCount,
      status: endCase.rows[0]?.status ?? null,
      assigned: endCase.rows[0]?.assigned_provider_user_id ?? null,
      end_requests: await count(client, `SELECT count(*)::int AS value FROM consultation_lifecycle.end_requests WHERE case_id=$1::uuid AND status='pending'`, [S.QA_CASE_IDS.lifecycleEndRequest]),
      end_status: await scalar(client, `SELECT status AS value FROM consultation_lifecycle.end_requests WHERE case_id=$1::uuid AND status='pending'`, [S.QA_CASE_IDS.lifecycleEndRequest]),
    },
  );
  report.eq(
    'DB-052',
    'second provider is verified, capable and available all week',
    { profiles: 1, capabilities: 1, availability_days: 7 },
    {
      profiles: await count(client, `SELECT count(*)::int AS value FROM pharmacist_services.provider_profiles WHERE user_id=$1::uuid`, [S.PROVIDER2_USER.user_id]),
      capabilities: await count(client, `SELECT count(*)::int AS value FROM pharmacist_services.capabilities c JOIN pharmacist_services.provider_profiles p ON p.provider_profile_id=c.provider_profile_id WHERE p.user_id=$1::uuid AND c.active=true`, [S.PROVIDER2_USER.user_id]),
      availability_days: await count(client, `SELECT count(*)::int AS value FROM pharmacist_services.availability a JOIN pharmacist_services.provider_profiles p ON p.provider_profile_id=a.provider_profile_id WHERE p.user_id=$1::uuid`, [S.PROVIDER2_USER.user_id]),
    },
  );
  report.eq(
    'DB-053',
    'lifecycle fixtures fabricate no notification, template, hold, appeal, survey or report',
    { notices: 0, templates: 0, holds: 0, appeals: 0, surveys: 0, reports: 0 },
    {
      notices: await count(client, `SELECT count(*)::int AS value FROM consultation_lifecycle.lifecycle_notices`),
      templates: await count(client, `SELECT count(*)::int AS value FROM consultation_lifecycle.notification_templates`),
      holds: await count(client, `SELECT count(*)::int AS value FROM consultation_commerce.wallet_holds WHERE amount_minor > 0`),
      appeals: await count(client, `SELECT count(*)::int AS value FROM consultation_lifecycle.appeals`),
      surveys: await count(client, `SELECT count(*)::int AS value FROM consultation_lifecycle.surveys`),
      reports: await count(client, `SELECT count(*)::int AS value FROM consultation_lifecycle.reports`),
    },
  );

  return report.summary();
}

async function verifyInvalid(client, report) {
  const planRes = await client.query(
    `SELECT key, quota_per_period, price_minor, duration_days, active, version
       FROM consultation_commerce.pro_plans ORDER BY quota_per_period`,
  );
  report.eq(
    'INV-001',
    'exactly three active plans remain priceless',
    [8, 15, 20].map((quota) => ({
      key: `pro_${quota}`,
      quota_per_period: quota,
      price_minor: null,
      duration_days: null,
      active: true,
      version: 1,
    })),
    planRes.rows.map((row) => ({
      key: row.key,
      quota_per_period: Number(row.quota_per_period),
      price_minor: row.price_minor,
      duration_days: row.duration_days,
      active: row.active,
      version: Number(row.version),
    })),
  );
  report.eq(
    'INV-002',
    'no invented price or duration',
    0,
    await count(client, `SELECT count(*)::int AS value FROM consultation_commerce.pro_plans WHERE price_minor IS NOT NULL OR duration_days IS NOT NULL`),
  );
  report.eq(
    'INV-003',
    'invalid DB has exactly one S18 user',
    1,
    await count(client, `SELECT count(*)::int AS value FROM auth.users WHERE email=$1`, [S.scenarioEmail('S18-plans-invalid')]),
  );
  report.eq(
    'INV-004',
    'invalid DB has no cases or orders',
    { cases: 0, orders: 0 },
    {
      cases: await count(client, `SELECT count(*)::int AS value FROM service_case.service_cases`),
      orders: await count(client, `SELECT count(*)::int AS value FROM consultation_commerce.consultation_orders`),
    },
  );
  return report.summary();
}

export async function verifyDatabase(cfg, options = {}) {
  assertSafeConfig(cfg);
  const report = createReporter();
  const client = clientFor(cfg);
  await client.connect();
  try {
    const summary = cfg.invalidDb || options.invalidDb
      ? await verifyInvalid(client, report)
      : await verifyHonest(client, cfg, report);
    return { ...summary, checks: report.checks, database: cfg.dbName, invalidDb: Boolean(cfg.invalidDb || options.invalidDb) };
  } finally {
    await client.end();
  }
}

function parseArgs() {
  const args = process.argv.slice(2);
  const overrides = {};
  let invalidDb = false;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--invalid-db') invalidDb = true;
    else if (arg === '--db-name') overrides.dbName = args[++i];
    else if (arg === '--host') overrides.host = args[++i];
    else if (arg === '--port') overrides.port = Number(args[++i]);
    else if (arg === '--user') overrides.user = args[++i];
    else if (arg === '--password') overrides.password = args[++i];
    else if (arg === '--help' || arg === '-h') {
      console.log(`Usage: node qa/consultation-commerce-db-verify.mjs [--invalid-db] [--db-name NAME] [--host HOST] [--port PORT] [--user USER] [--password PASS]`);
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return { overrides, invalidDb };
}

async function main() {
  const { overrides, invalidDb } = parseArgs();
  const cfg = getVerifyConfig({ ...overrides, invalidDb: invalidDb || undefined });
  if (invalidDb && !cfg.dbName.includes('invalid')) cfg.dbName = S.INVALID_DB_NAME;
  const result = await verifyDatabase(cfg);
  console.log(`[verify] database=${result.database} total=${result.total} pass=${result.pass} fail=${result.fail}`);
  if (result.fail > 0) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(`[verify] FAILED: ${error.message}`);
    process.exitCode = 1;
  });
}
