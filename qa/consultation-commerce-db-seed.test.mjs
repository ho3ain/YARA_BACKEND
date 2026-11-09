/**
 * Pure contract tests for the REAL PostgreSQL consultation-commerce seed.
 * No database and no network are required; the PostgreSQL path is exercised by
 * `npm run qa:consultation-db:verify` and by the seed's own post-run gate.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import * as S from './consultation-commerce-db-state.mjs';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const constantsTs = fs.readFileSync(
  path.join(REPO_ROOT, 'src/modules/consultation-commerce/constants.ts'),
  'utf8',
);
const serviceCaseConstantsTs = fs.readFileSync(
  path.join(REPO_ROOT, 'src/modules/service-case/constants.ts'),
  'utf8',
);

function extractQuotedArray(source, marker) {
  const start = source.indexOf(marker);
  assert.notEqual(start, -1, `${marker} must exist`);
  const end = source.indexOf('] as const', start);
  assert.notEqual(end, -1, `${marker} must end with ] as const`);
  return [...source.slice(start, end).matchAll(/'([^']+)'/g)].map((match) => match[1]);
}

test('exactly 18 unique scenarios with S02 as default', () => {
  assert.equal(S.SCENARIOS.length, 18);
  assert.equal(new Set(S.SCENARIOS.map((scenario) => scenario.id)).size, 18);
  assert.equal(S.DEFAULT_SCENARIO_ID, 'S02-full');
  assert.equal(S.getScenario('missing')?.id ?? null, null);
  const fallback = S.buildScenarioState('missing');
  assert.equal(fallback.cases, 'all');
  assert.equal(S.FROZEN.CASE_STATUSES.length, 12);
});

test('scenario catalogue is deep-cloned and cannot mutate the frozen seed', () => {
  const before = JSON.stringify(S.getScenario('S02-full').state);
  const state = S.buildScenarioState('S02-full');
  state.wallet.cash_minor = -1;
  state.notes_fa.push('mutated clone');
  assert.equal(JSON.stringify(S.getScenario('S02-full').state), before);
  assert.equal(S.scenarioCatalogue().length, 18);
});

test('frozen owner values are exact and internally consistent', () => {
  assert.equal(S.FROZEN.IRR_PER_TOMAN, 10);
  assert.equal(S.FROZEN.CURRENCY, 'IRR');
  assert.equal(S.FROZEN.SINGLE_PRICE_MINOR, 500_000);
  assert.equal(S.FROZEN.PROVIDER_SHARE_MINOR, 350_000);
  assert.equal(S.FROZEN.PLATFORM_SHARE_MINOR, 150_000);
  assert.equal(S.FROZEN.PROVIDER_SHARE_MINOR + S.FROZEN.PLATFORM_SHARE_MINOR, S.FROZEN.SINGLE_PRICE_MINOR);
  assert.deepEqual([...S.FROZEN.PLAN_QUOTAS], [8, 15, 20]);
  assert.equal(S.FROZEN.INITIAL_TRIALS, 2);
  assert.equal(S.FROZEN.RESERVED_MINOR, 1_000_000);
  assert.equal(S.FROZEN.SETTLEMENT_DAYS, 14);
  assert.deepEqual([...S.FROZEN.ALLOWED_MIMES], ['image/jpeg', 'image/png', 'application/pdf']);
  assert.equal(S.PRICE_SNAPSHOT.amount_minor, 500_000);
  assert.equal(S.PRICE_SNAPSHOT.provider_share_minor, 350_000);
  assert.equal(S.PRICE_SNAPSHOT.platform_share_minor, 150_000);
  assert.equal(S.PRICE_SNAPSHOT.currency, 'IRR');
});

test('backend frozen constants still match the seed values', () => {
  assert.match(constantsTs, /IRR_PER_TOMAN = 10/);
  assert.match(constantsTs, /single_price_minor: tomanToMinor\(50_000\)/);
  assert.match(constantsTs, /provider_share_minor: tomanToMinor\(35_000\)/);
  assert.match(constantsTs, /platform_share_minor: tomanToMinor\(15_000\)/);
  assert.match(constantsTs, /plan_quotas: \[8, 15, 20\]/);
  assert.match(constantsTs, /viewer_ttl_seconds: null/);
  assert.match(constantsTs, /notice_text_fa: null/);
  assert.match(constantsTs, /plan_prices_minor: null/);
  assert.match(constantsTs, /duration_days: null/);
  assert.match(constantsTs, /enabled: false/);
  assert.match(constantsTs, /fee_minor: null/);
  assert.match(constantsTs, /automatic_refunds_enabled: false/);
  assert.match(constantsTs, /cash_withdrawal_enabled: false/);
});

test('policy keys, open decisions and case statuses match backend source', () => {
  assert.deepEqual(
    extractQuotedArray(constantsTs, 'export const COMMERCE_POLICY_KEYS = ['),
    [...S.COMMERCE_POLICY_KEYS],
  );
  assert.deepEqual(
    extractQuotedArray(constantsTs, 'export const OPEN_DECISION_KEYS = ['),
    [...S.OPEN_DECISION_KEYS],
  );
  assert.equal(S.OPEN_DECISION_KEYS.length, 27);
  assert.deepEqual(
    extractQuotedArray(serviceCaseConstantsTs, 'export const CASE_STATUSES = ['),
    [...S.FROZEN.CASE_STATUSES],
  );
  assert.equal(S.FROZEN.CASE_STATUSES.length, 12);
  assert.deepEqual([...S.FROZEN.TERMINAL_CASE_STATUSES], ['completed', 'cancelled', 'refunded']);
});

test('owner-open values stay null / inactive / fail-closed', () => {
  assert.equal(S.FROZEN_DEFAULTS.pro.plan_prices_minor, null);
  assert.equal(S.FROZEN_DEFAULTS.pro.duration_days, null);
  assert.equal(S.FROZEN_DEFAULTS.doctor.enabled, false);
  assert.equal(S.FROZEN_DEFAULTS.doctor.fee_minor, null);
  assert.equal(S.FROZEN_DEFAULTS.doctor.in_pro, false);
  assert.equal(S.FROZEN_DEFAULTS.doctor.structure_ready, true);
  assert.equal(S.FROZEN_DEFAULTS.files.viewer_ttl_seconds, null);
  assert.equal(S.FROZEN_DEFAULTS.safety.notice_text_fa, null);
  assert.equal(S.FROZEN_DEFAULTS.operations.alert_thresholds, null);
  assert.equal(S.FROZEN_DEFAULTS.operations.on_call_owner, null);
  assert.equal(S.FROZEN_DEFAULTS.refund.automatic_refunds_enabled, false);
  assert.equal(S.FROZEN_DEFAULTS.wallet.cash_withdrawal_enabled, false);
  assert.equal(S.DOCTOR_SERVICE_TYPE_DESCRIPTOR.enabled, false);
  assert.equal(S.DOCTOR_SERVICE_TYPE_DESCRIPTOR.fee_minor, null);
  assert.equal(S.SUBSCRIPTION_CONVERGENCE.mode, 'converged');
  assert.equal(S.QA_SEED_MARKER.product_approval, false);
  assert.equal(S.QA_SEED_MARKER.psp_provider, null);
  assert.equal(S.QA_SEED_MARKER.scanner_vendor, null);
});

test('no honest scenario invents an active Pro plan, price or duration', () => {
  for (const scenario of S.SCENARIOS.filter((item) => !item.contractViolation)) {
    const serialized = JSON.stringify(scenario.state);
    assert.doesNotMatch(serialized, /"active":true/);
    assert.doesNotMatch(serialized, /"price_minor":[1-9]/);
    assert.doesNotMatch(serialized, /"duration_days":[1-9]/);
  }
  const s18 = S.getScenario('S18-plans-invalid');
  assert.equal(s18.contractViolation, true);
  assert.equal(s18.seedable, 'invalid-db');
  assert.equal(s18.invalidPlans, true);
});

test('S02 covers all 12 statuses; S03/S04/S12/S15/S16 have exact DB states', () => {
  const s02 = S.getScenario('S02-full').state;
  assert.equal(s02.cases, 'all');
  assert.equal(s02.wallet.cash_minor, 1_500_000);
  assert.equal(s02.wallet.compensatory_minor, 500_000);
  assert.equal(s02.trial.remaining_count, 1);
  assert.equal(s02.messages, true);
  assert.equal(s02.attachments, true);

  const s03 = S.getScenario('S03-pro-active').state;
  assert.equal(s03.proQuota, 8);
  assert.equal(s03.trial.remaining_count, 0);
  assert.equal(s03.trial.wiped_by_pro, true);
  assert.equal(s03.cases[0].case_id, S.QA_CASE_IDS.proCase);

  const s04 = S.getScenario('S04-no-funds').state;
  assert.equal(s04.wallet.cash_minor, 0);
  assert.equal(s04.wallet.compensatory_minor, 0);
  assert.equal(s04.trial.remaining_count, 0);
  assert.equal(s04.proQuota, 0);

  assert.equal(S.getScenario('S12-conflict').state.duplicateOrder, true);
  assert.equal(S.getScenario('S15-deep-link').state.cases[0].case_id, S.QA_CASE_IDS.deepLink);
  assert.equal(S.getScenario('S16-case-draft').state.cases[0].case_id, S.QA_CASE_IDS.draft);
  assert.equal(S.getScenario('S07-terminal').state.cases[0].case_id, S.QA_CASE_IDS.completed);
});

test('HTTP-only error states are declared, not faked as DB rows', () => {
  const expected = {
    'S08-permission-denied': { status: 403, code: 'FORBIDDEN', message: 'PERMISSION_DENIED' },
    'S09-server-error': { status: 500, code: 'INTERNAL_ERROR', message: 'QA fixture 500' },
    'S10-unauthorized': { status: 401, code: 'UNAUTHORIZED', message: 'SESSION_EXPIRED' },
    'S11-not-found': { status: 404, code: 'NOT_FOUND', message: 'CASE_NOT_FOUND' },
    'S12-conflict': { status: 409, code: 'CONFLICT', message: 'ORDER_ALREADY_EXISTS_FOR_CASE' },
    'S13-rate-limited': { status: 429, code: 'TOO_MANY_REQUESTS', message: 'RATE_LIMITED' },
  };
  for (const [id, envelope] of Object.entries(expected)) {
    const scenario = S.getScenario(id);
    assert.deepEqual({ ...scenario.transport }, envelope);
  }
  assert.equal(S.getScenario('S09-server-error').seedable, false);
  assert.equal(S.getScenario('S10-unauthorized').seedable, false);
  assert.equal(S.getScenario('S13-rate-limited').seedable, false);
  assert.equal(S.getScenario('S08-permission-denied').seedable, 'partial');
  assert.equal(S.getScenario('S11-not-found').seedable, 'partial');
  assert.equal(S.getScenario('S11-not-found').prerequisites.not_found_case_id, S.QA_CASE_IDS.notFound);
  assert.equal(S.getScenario('S08-permission-denied').prerequisites.foreign_case_owner, 'S02-full');
});

test('out-of-scope capabilities remain closed', () => {
  assert.equal(S.OUT_OF_SCOPE_PATHS.length, 10);
  for (const route of S.OUT_OF_SCOPE_PATHS) {
    assert.match(route, /^\/(service-cases|service-catalog)\//);
  }
  assert.ok(S.OUT_OF_SCOPE_PATHS.every((route) => !route.includes('subscription')));
});

test('QA identities are deterministic, unique and phone numbers fit varchar(20)', () => {
  assert.equal(S.ALL_USERS.length, 24);
  assert.equal(new Set(S.ALL_USERS.map((user) => user.user_id)).size, 24);
  assert.equal(new Set(S.ALL_USERS.map((user) => user.email)).size, 24);
  assert.equal(new Set(S.ALL_USERS.map((user) => user.phone)).size, 24);
  for (const user of S.ALL_USERS) {
    assert.match(user.user_id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    assert.ok(user.phone.length <= 20);
    assert.ok(user.email.endsWith(`@${S.QA_EMAIL_DOMAIN}`));
  }
  assert.equal(S.uuidFrom(' stable '), S.uuidFrom(' stable '));
  assert.notEqual(S.uuidFrom('a'), S.uuidFrom('b'));
  assert.equal(S.scenarioUserId('S02-full'), S.scenarioUser('S02-full').user_id);
});

test('hashConfig is order-independent and matches the backend stable-stringify idea', () => {
  const a = { z: 1, a: { y: 2, b: 3 }, n: null };
  const b = { n: null, a: { b: 3, y: 2 }, z: 1 };
  assert.equal(S.stableStringify(a), S.stableStringify(b));
  assert.equal(S.hashConfig(a), S.hashConfig(b));
  assert.equal(S.hashConfig(S.FROZEN_DEFAULTS.pricing).length, 64);
});

test('consolidated manual-test lifecycle fixtures are deterministic and fail-closed', () => {
  assert.equal(S.QA_LIFECYCLE_USER.role, 'patient');
  assert.equal(S.PROVIDER2_USER.role, 'pharmacist');
  assert.equal(S.DOCTOR_USER.role, 'doctor');
  assert.equal(S.QA_CASE_IDS.lifecycleQueue, '88888888-8888-4888-8888-888888888888');
  assert.equal(S.QA_CASE_IDS.lifecycleEndRequest, '99999999-9999-4999-8999-999999999999');
  assert.equal(S.LIFECYCLE_FIXTURES.pending_order_status, 'pending_acceptance');
  assert.equal(S.LIFECYCLE_FIXTURES.pending_order_method, 'free_trial');
  assert.equal(S.LIFECYCLE_FIXTURES.pending_order_service_type_key, 'pharmacist');
  assert.equal(S.LIFECYCLE_FIXTURES.end_request_reason_code, 'ANSWERED');
  assert.equal(S.LIFECYCLE_FIXTURES.end_request_status, 'pending');
  assert.equal(S.LIFECYCLE_FIXTURES.qa_only, true);
  assert.equal(S.LIFECYCLE_FIXTURES.product_approval, false);
  assert.equal(S.LIFECYCLE_FIXTURES.doctor_enabled, false);
  assert.equal(S.LIFECYCLE_FIXTURES.no_fabricated_notification, true);
  assert.equal(S.LIFECYCLE_FIXTURES.no_fabricated_payment, true);
  assert.equal(S.LIFECYCLE_FIXTURES.no_fabricated_clean_attachment, true);
});

test('QA text and snapshots contain no PHI, token, secret or plaintext credential', () => {
  const serialized = JSON.stringify({
    QA_TEXT: S.QA_TEXT,
    QA_SEED_MARKER: S.QA_SEED_MARKER,
    PRICE_SNAPSHOT: S.PRICE_SNAPSHOT,
    CATALOG: S.CATALOG,
  });
  for (const forbidden of ['Bearer ', 'password_hash', 'access_token', 'JWT_', 'Authorization:']) {
    assert.equal(serialized.includes(forbidden), false);
  }
  assert.equal(Object.values(S.QA_TEXT).every((value) => value.startsWith('QA_')), true);
});

test('stable QA ids are exact for deep links and error prerequisites', () => {
  assert.equal(S.QA_CASE_IDS.deepLink, '11111111-1111-4111-8111-111111111111');
  assert.equal(S.QA_CASE_IDS.draft, '22222222-2222-4222-8222-222222222222');
  assert.equal(S.QA_CASE_IDS.completed, '33333333-3333-4333-8333-333333333333');
  assert.equal(S.QA_CASE_IDS.notFound, '00000000-0000-4000-8000-000000000404');
  assert.equal(S.caseNumberFor(2, 7), 'QA-02-007');
  assert.equal(S.conversationIdFor(S.QA_CASE_IDS.deepLink), S.conversationIdFor(S.QA_CASE_IDS.deepLink));
});

test('safe DB-name prefix and explicit invalid DB are separated', () => {
  assert.match(S.DEFAULT_DB_NAME, /^yara_consultation_qa/);
  assert.match(S.INVALID_DB_NAME, /^yara_consultation_qa/);
  assert.notEqual(S.DEFAULT_DB_NAME, S.INVALID_DB_NAME);
  assert.equal(S.RLS_ROLE, 'yara_consultation_qa_rls');
  assert.equal(S.SYSTEM_ACTOR, '00000000-0000-0000-0000-000000000001');
});

test('consolidated owner-document decisions are mirrored in the DB seed state', () => {
  assert.match(constantsTs, /export const CONVERGED_POLICY_V2/);
  assert.match(constantsTs, /export const LIFECYCLE_DEFAULTS/);
  assert.equal(S.CONVERGED_DEFAULTS.pricing.provider_share_minor, null);
  assert.equal(S.CONVERGED_DEFAULTS.pricing.platform_share_minor, null);
  assert.equal(S.CONVERGED_DEFAULTS.pricing.share_decision_pending, true);
  assert.deepEqual([...S.CONVERGED_DEFAULTS.settlement.calendar_days], [14, 28]);
  assert.equal(S.CONVERGED_DEFAULTS.settlement.interval_days, null);
  assert.equal(S.CONVERGED_DEFAULTS.settlement.reserved_minor, null);
  assert.equal(S.CONVERGED_DEFAULTS.settlement.earning_trigger, 'patient_confirmed_end_and_no_appeal');
  assert.equal(S.CONVERGED_DEFAULTS.files.provider_access_until, 'closed_plus_72h');
  assert.equal(S.CONVERGED_DEFAULTS.files.access_window_hours, 72);
  assert.equal(S.CONVERGED_DEFAULTS.doctor.enabled, false);
  assert.equal(S.CONVERGED_DEFAULTS.doctor.structure_ready, true);
  assert.equal(S.LIFECYCLE_DEFAULTS.acceptance_due_minutes, 30);
  assert.equal(S.LIFECYCLE_DEFAULTS.response_due_minutes, 15);
  assert.equal(S.LIFECYCLE_DEFAULTS.chat_duration_hours, 24);
  assert.equal(S.LIFECYCLE_DEFAULTS.record_access_hours, 72);
  assert.equal(S.LIFECYCLE_DEFAULTS.appeal_window_hours, 72);
  assert.deepEqual([...S.LIFECYCLE_DEFAULTS.settlement_calendar_days], [14, 28]);
  assert.equal(S.LIFECYCLE_DEFAULTS.minimum_initial_top_up_minor, null);
  assert.equal(S.LIFECYCLE_DEFAULTS.initial_gift_credit_minor, null);
  assert.equal(S.LIFECYCLE_DEFAULTS.doctor_enabled, false);
  assert.equal(S.DOCTOR_SERVICE_TYPE_DESCRIPTOR.structure_ready, true);
});

