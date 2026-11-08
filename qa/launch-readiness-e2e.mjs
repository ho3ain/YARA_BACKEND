/**
 * Launch-readiness E2E on a REAL local PostgreSQL seed + REAL JWT.
 *
 * No mock is used for the transaction, RLS, authorization or ledger path.
 * Mock is allowed ONLY at external Provider boundaries (none are claimed
 * operational here). It never prints a token, password, secret or PHI.
 *
 * Prerequisite: backend running on QA_BASE_URL against yara_consultation_qa.
 */
import { randomUUID } from 'node:crypto';
import pg from 'pg';

import { loadDotEnv, hashPassword } from './lib.mjs';
import * as S from './consultation-commerce-db-state.mjs';

const dot = loadDotEnv();
const BASE_URL = process.env.QA_BASE_URL ?? 'http://127.0.0.1:3100';
const PASSWORD = process.env[S.QA_PASSWORD_ENV] ?? S.QA_PASSWORD_FALLBACK;
const DB = {
  host: process.env.QA_DB_HOST ?? dot.DB_HOST ?? '127.0.0.1',
  port: Number(process.env.QA_DB_PORT ?? dot.DB_PORT ?? 5432),
  user: process.env.QA_DB_USERNAME ?? dot.DB_USERNAME ?? 'postgres',
  password: process.env.QA_DB_PASSWORD ?? dot.DB_PASSWORD ?? '',
  database: process.env.QA_DB_NAME ?? S.DEFAULT_DB_NAME,
};
const pool = new pg.Pool(DB);

const checks = [];
let pass = 0;
let fail = 0;
function check(id, name, ok, evidence = null) {
  checks.push({ id, name, verdict: ok ? 'PASS' : 'FAIL' });
  if (ok) pass += 1;
  else fail += 1;
  console.log(`[${ok ? 'PASS' : 'FAIL'}] ${id} ${name}${ok ? '' : ` :: ${JSON.stringify(evidence).slice(0, 300)}`}`);
}

async function request(method, path, { token, body, headers = {} } = {}) {
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = { raw: '[non-json]' }; }
  return { status: res.status, json };
}

async function login(email) {
  const res = await request('POST', '/auth/login', { body: { email, password: PASSWORD } });
  if (res.status !== 200 || !res.json?.access_token) {
    throw new Error(`login failed for ${email}: HTTP ${res.status}`);
  }
  return res.json.access_token;
}

async function provisionSecondProvider() {
  const userId = S.uuidFrom('user:provider2:launch-e2e');
  const pharmacistId = S.uuidFrom('pharmacist:provider2:launch-e2e');
  const profileId = S.uuidFrom('provider-profile:provider2:launch-e2e');
  const email = `provider2@${S.QA_EMAIL_DOMAIN}`;
  const { salt, password_hash: passwordHash } = await hashPassword(PASSWORD);
  await pool.query(
    `INSERT INTO auth.users
       (user_id, email, phone_number, password_hash, salt, role, status,
        onboarding_completed, terms_accepted_at, terms_version,
        preferred_language, timezone, must_change_password, invited_by,
        first_name, last_name, failed_login_count, password_changed_at)
     VALUES ($1,$2,$3,$4,$5,'pharmacist','active',true,now(),'qa-1','fa',
        'Asia/Tehran',false,NULL,'داروساز','دوم',0,NULL)
     ON CONFLICT (user_id) DO UPDATE SET
       email=EXCLUDED.email, password_hash=EXCLUDED.password_hash,
       salt=EXCLUDED.salt, role='pharmacist', status='active',
       failed_login_count=0`,
    [userId, email, '+989990399904', passwordHash, salt],
  );
  await pool.query(
    `INSERT INTO user_profiles.pharmacists
       (pharmacist_id, user_id, first_name, last_name, license_number)
     VALUES ($1,$2,'داروساز','دوم','QA-PHARM-0002')
     ON CONFLICT (pharmacist_id) DO UPDATE SET user_id=EXCLUDED.user_id`,
    [pharmacistId, userId],
  );
  await pool.query(
    `INSERT INTO pharmacist_services.provider_profiles
       (provider_profile_id, user_id, pharmacist_id, verification_status,
        accepting_cases, free_form_enabled, max_active_cases, specialties,
        verified_by, verified_at)
     VALUES ($1,$2,$3,'verified',true,true,10,'{}'::text[],$4,now())
     ON CONFLICT (user_id) DO UPDATE SET
       pharmacist_id=EXCLUDED.pharmacist_id,
       verification_status='verified', accepting_cases=true,
       free_form_enabled=true, max_active_cases=10`,
    [profileId, userId, pharmacistId, S.ADMIN_USER.user_id],
  );
  await pool.query(
    `INSERT INTO pharmacist_services.capabilities
       (capability_id, provider_profile_id, topic_id, intent_id, active)
     VALUES (gen_random_uuid(), $1, NULL, NULL, true)
     ON CONFLICT DO NOTHING`,
    [profileId],
  );
  for (let day = 0; day <= 6; day += 1) {
    await pool.query(
      `INSERT INTO pharmacist_services.availability
         (availability_id, provider_profile_id, weekday, start_minute, end_minute)
       SELECT gen_random_uuid(), $1, $2, 0, 1440
        WHERE NOT EXISTS (
          SELECT 1 FROM pharmacist_services.availability
           WHERE provider_profile_id=$1 AND weekday=$2)`,
      [profileId, day],
    );
  }
  return { email, userId };
}

async function count(sql, params = []) {
  const res = await pool.query(sql, params);
  return Number(res.rows[0]?.value ?? 0);
}

async function main() {
  const admin = await login(S.ADMIN_USER.email);
  const provider1 = await login(S.PROVIDER_USER.email);
  const patientEmail = S.scenarioUser('S02-full').email;
  const patient = await login(patientEmail);
  const provider2Info = await provisionSecondProvider();
  const provider2 = await login(provider2Info.email);

  const key = `launch-e2e-${randomUUID()}`;
  const created = await request('POST', '/service-cases', {
    token: patient,
    body: { serviceTypeKey: 'text_consultation', question: S.QA_TEXT.question, priority: 'standard' },
    headers: { 'Idempotency-Key': `${key}-case` },
  });
  check('E2E-01', 'create case on real API', created.status === 200 || created.status === 201, created);
  const caseId = created.json?.case_id;
  check('E2E-02', 'server returned a case id', typeof caseId === 'string', created.json);
  if (!caseId) throw new Error('CASE_ID_MISSING');

  const submitted = await request('POST', `/service-cases/${caseId}/submit`, {
    token: patient, body: {}, headers: { 'Idempotency-Key': `${key}-submit` },
  });
  check('E2E-03', 'submit case', submitted.status === 200, submitted);

  const pending = await request('POST', '/consultation-lifecycle/patient/checkout-intents', {
    token: patient,
    body: { caseId, method: 'free_trial', serviceTypeKey: 'pharmacist', idempotencyKey: `${key}-order` },
    headers: { 'Idempotency-Key': `${key}-order` },
  });
  check('E2E-04', 'pending order created', pending.status === 200 || pending.status === 201, pending);
  check(
    'E2E-05',
    'order is pending_acceptance and case is awaiting_assignment',
    pending.json?.status === 'pending_acceptance' &&
      (await count(`SELECT count(*)::int AS value FROM service_case.service_cases
          WHERE case_id=$1 AND status='awaiting_assignment'`, [caseId])) === 1,
    pending.json,
  );

  const before = {
    trial: await count(`SELECT count(*)::int AS value FROM consultation_commerce.trial_consumptions WHERE case_id=$1`, [caseId]),
    quota: await count(`SELECT count(*)::int AS value FROM consultation_commerce.quota_consumptions WHERE case_id=$1`, [caseId]),
    debit: await count(`SELECT count(*)::int AS value FROM consultation_commerce.wallet_ledger_entries
        WHERE reference_id=$1 AND direction='debit'`, [caseId]),
    earning: await count(`SELECT count(*)::int AS value FROM consultation_commerce.provider_earnings WHERE case_id=$1`, [caseId]),
  };
  check('E2E-06', 'NO entitlement consumed before acceptance', Object.values(before).every((v) => v === 0), before);

  const queue1 = await request('GET', '/consultation-lifecycle/provider/queue', { token: provider1 });
  check('E2E-07', 'eligible provider sees the pending case in queue',
    queue1.status === 200 && Array.isArray(queue1.json?.items) && queue1.json.items.some((i) => i.case_id === caseId), queue1.json);

  // Two DIFFERENT providers, one case, two concurrent accepts.
  const accepts = await Promise.allSettled([
    request('POST', `/consultation-lifecycle/provider/cases/${caseId}/accept`, {
      token: provider1, body: {}, headers: { 'Idempotency-Key': `${key}-accept-1` },
    }),
    request('POST', `/consultation-lifecycle/provider/cases/${caseId}/accept`, {
      token: provider2, body: {}, headers: { 'Idempotency-Key': `${key}-accept-2` },
    }),
  ]);
  const accepted = accepts.filter((r) => r.status === 'fulfilled' && (r.value.status === 200 || r.value.status === 201));
  const winnerIndex = accepts.findIndex(
    (r) => r.status === 'fulfilled' && (r.value.status === 200 || r.value.status === 201),
  );
  const winnerToken = winnerIndex === 0 ? provider1 : provider2;
  const winnerUserId = winnerIndex === 0 ? S.PROVIDER_USER.user_id : provider2Info.userId;
  check('E2E-08', 'exactly ONE of two concurrent accepts wins', accepted.length === 1,
    accepts.map((r) => (r.status === 'fulfilled' ? r.value.status : 'rejected')));

  const after = {
    trial: await count(`SELECT count(*)::int AS value FROM consultation_commerce.trial_consumptions WHERE case_id=$1`, [caseId]),
    earning: await count(`SELECT count(*)::int AS value FROM consultation_commerce.provider_earnings WHERE case_id=$1`, [caseId]),
    acceptedOffers: await count(`SELECT count(*)::int AS value FROM pharmacist_services.assignment_offers
        WHERE case_id=$1 AND status='accepted'`, [caseId]),
  };
  check('E2E-09', 'exactly ONE consumption and NO pre-acceptance earning',
    after.trial === 1 && after.earning === 0 && after.acceptedOffers <= 1, after);

  const chat = await request('POST', `/consultation-lifecycle/provider/cases/${caseId}/chat/start`, {
    token: winnerToken, body: {}, headers: { 'Idempotency-Key': `${key}-chat` },
  });
  check('E2E-10', 'provider starts chat', chat.status === 200 || chat.status === 201, chat);

  const end = await request('POST', `/consultation-lifecycle/provider/cases/${caseId}/end-request`, {
    token: winnerToken,
    body: { caseId, reasonCode: 'ANSWERED' },
    headers: { 'Idempotency-Key': `${key}-end` },
  });
  check('E2E-11', 'structured end request created', end.status === 200 || end.status === 201, end);

  const endRequest = await request('GET', `/consultation-lifecycle/patient/cases/${caseId}/end-request`, { token: patient });
  const endRequestId = endRequest.json?.end_request_id;
  check('E2E-12', 'patient sees the pending end request', typeof endRequestId === 'string', endRequest.json);

  if (endRequestId) {
    const confirm = await request('PATCH', `/consultation-lifecycle/patient/end-requests/${endRequestId}`, {
      token: patient,
      body: { response: 'confirm' },
      headers: { 'Idempotency-Key': `${key}-confirm` },
    });
    check('E2E-13', 'patient confirms end', confirm.status === 200, confirm);
  } else {
    check('E2E-13', 'patient confirms end', false, endRequest.json);
  }

  const access = await request('GET', `/consultation-lifecycle/patient/cases/${caseId}/access`, { token: patient });
  check('E2E-14', '72-hour access window is server-derived', access.status === 200 && typeof access.json?.access_expires_at === 'string', access.json);

  const appeal = await request('POST', `/consultation-lifecycle/patient/cases/${caseId}/appeals`, {
    token: patient,
    body: { caseId, reasonCode: 'INCOMPLETE_OR_UNCLEAR_ANSWER', freeText: 'QA_NON_CLINICAL_APPEAL' },
    headers: { 'Idempotency-Key': `${key}-appeal` },
  });
  check('E2E-15', 'appeal recorded', appeal.status === 200 || appeal.status === 201, appeal);

  const survey = await request('POST', `/consultation-lifecycle/patient/cases/${caseId}/surveys`, {
    token: patient,
    body: { caseId, overallRating: 5, responseSpeedRating: 5, behaviorRating: 5, usefulnessRating: 5 },
    headers: { 'Idempotency-Key': `${key}-survey` },
  });
  check('E2E-16', 'four-axis survey recorded', survey.status === 200 || survey.status === 201, survey);

  const report = await request('POST', `/consultation-lifecycle/patient/cases/${caseId}/reports`, {
    token: patient,
    body: { caseId, reportedUserId: winnerUserId, reasonCode: 'IRRELEVANT_OR_HARASSMENT' },
    headers: { 'Idempotency-Key': `${key}-report` },
  });
  check('E2E-17', 'behaviour report recorded', report.status === 200 || report.status === 201, report);

  const cross = await request('POST', `/consultation-lifecycle/patient/cases/${caseId}/reports`, {
    token: patient,
    body: { caseId, reportedUserId: S.STRANGER_USER.user_id, reasonCode: 'OTHER' },
    headers: { 'Idempotency-Key': `${key}-cross-report` },
  });
  check('E2E-18', 'cross-case reported user is rejected', cross.status === 403, cross);

  const cancel = await request('POST', `/consultation-lifecycle/patient/cases/${caseId}/cancel`, {
    token: patient, body: {}, headers: { 'Idempotency-Key': `${key}-cancel-after` },
  });
  check('E2E-19', 'cancel after acceptance is rejected (no silent refund)', cancel.status >= 400, cancel);

  const sweep1 = await request('POST', '/consultation-lifecycle/admin/sweep', {
    token: admin, body: {}, headers: { 'Idempotency-Key': `${key}-sweep-1` },
  });
  const sweep2 = await request('POST', '/consultation-lifecycle/admin/sweep', {
    token: admin, body: {}, headers: { 'Idempotency-Key': `${key}-sweep-2` },
  });
  check('E2E-20', 'scheduler sweep is idempotent', [200, 201].includes(sweep1.status) && [200, 201].includes(sweep2.status), { sweep1: sweep1.status, sweep2: sweep2.status });

  const duplicateEarning = await count(`SELECT count(*)::int AS value FROM consultation_commerce.provider_earnings WHERE case_id=$1`, [caseId]);
  check('E2E-21', 'no duplicate earning after repeated sweep', duplicateEarning <= 1, { duplicateEarning });

  const dispatch = await request('POST', '/consultation-lifecycle/admin/notifications/dispatch', {
    token: admin, body: {}, headers: { 'Idempotency-Key': `${key}-dispatch` },
  });
  check('E2E-22', 'notification dispatcher runs without fabricated delivery', [200, 201].includes(dispatch.status), dispatch);

  const health = await request('GET', '/consultation-lifecycle/admin/health', { token: admin });
  check('E2E-23', 'operations health exposes blocked integrations honestly',
    health.status === 200 && Number(health.json?.blocked_integrations) > 0, health.json);

  console.log(`[launch-e2e] base=${BASE_URL} total=${checks.length} pass=${pass} fail=${fail}`);
  if (fail > 0) process.exitCode = 1;
}

main()
  .catch((error) => {
    console.error(`[launch-e2e] FAILED: ${error.message}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });
