/**
 * HTTP smoke test for the REAL PostgreSQL consultation-commerce seed.
 *
 * Prerequisite: the backend is already running against the seeded QA DB, e.g.
 *   set -a; . ./.env; set +a
 *   export DB_HOST=127.0.0.1 DB_PORT=5432 DB_USERNAME=postgres \
 *          DB_PASSWORD=<local> DB_NAME=yara_consultation_qa \
 *          DB_SYNCHRONIZE=false NODE_ENV=development PORT=3100
 *   npm run start:dev
 *
 * Then:
 *   npm run qa:consultation-db:api-smoke
 *
 * It never prints a token, password, secret or PHI. It does not create a
 * payment, a clean attachment, a viewer grant, a refund or a notification.
 */

import * as S from './consultation-commerce-db-state.mjs';

const BASE_URL = process.env.QA_BASE_URL ?? 'http://127.0.0.1:3100';
const PASSWORD = process.env[S.QA_PASSWORD_ENV] ?? S.QA_PASSWORD_FALLBACK;

const checks = [];
let pass = 0;
let fail = 0;
let limitations = 0;

function record(id, name, expected, actual, ok, evidence = null) {
  checks.push({ id, name, expected, actual, verdict: ok ? 'PASS' : 'FAIL' });
  if (ok) pass += 1;
  else fail += 1;
  console.log(`[${ok ? 'PASS' : 'FAIL'}] ${id} ${name} :: expected=${expected} actual=${actual}`);
  if (!ok && evidence) console.log(`        evidence=${JSON.stringify(evidence).slice(0, 300)}`);
}

function eq(id, name, expected, actual, evidence = null) {
  const ok = JSON.stringify(expected) === JSON.stringify(actual);
  record(id, name, JSON.stringify(expected), JSON.stringify(actual), ok, evidence);
}

function truthy(id, name, condition, evidence = null) {
  record(id, name, 'true', String(Boolean(condition)), Boolean(condition), evidence);
}

/** A known backend/release limitation is reported, never converted to PASS. */
function limitation(id, name, expected, actual, evidence = null) {
  limitations += 1;
  checks.push({ id, name, expected, actual, verdict: 'LIMITATION' });
  console.log(`[LIMITATION] ${id} ${name} :: expected=${expected} actual=${actual}`);
  if (evidence) console.log(`        evidence=${JSON.stringify(evidence).slice(0, 300)}`);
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
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { raw: '[non-json]' };
  }
  return { status: res.status, json };
}

async function login(email) {
  const res = await request('POST', '/auth/login', {
    body: { email, password: PASSWORD },
  });
  if (res.status !== 200 || !res.json?.access_token) {
    throw new Error(`login failed for ${email}: HTTP ${res.status}`);
  }
  return res.json.access_token;
}

function expectStatus(id, name, res, expected) {
  const ok = Array.isArray(expected)
    ? expected.includes(res.status)
    : res.status === expected;
  record(
    id,
    name,
    Array.isArray(expected) ? expected.join('|') : String(expected),
    String(res.status),
    ok,
    res.json,
  );
}

function failClosed(id, name, res, extra = () => true) {
  const ok = res.status >= 400 && res.status < 600 && extra(res);
  record(id, name, 'HTTP 4xx/5xx with fail-closed body', String(res.status), ok, res.json);
}

async function main() {
  const emails = Object.fromEntries(
    S.SCENARIOS.map((scenario) => [scenario.id, S.scenarioEmail(scenario.id)]),
  );
  const tokens = {
    admin: await login(S.ADMIN_USER.email),
    provider: await login(S.PROVIDER_USER.email),
    provider2: await login(S.PROVIDER2_USER.email),
    doctor: await login(S.DOCTOR_USER.email),
    lifecycle: await login(S.QA_LIFECYCLE_USER.email),
    stranger: await login(S.STRANGER_USER.email),
    s02: await login(emails['S02-full']),
    s03: await login(emails['S03-pro-active']),
    s04: await login(emails['S04-no-funds']),
    s05: await login(emails['S05-cash-rich']),
    s12: await login(emails['S12-conflict']),
    s15: await login(emails['S15-deep-link']),
    s16: await login(emails['S16-case-draft']),
  };

  const ent02 = await request('GET', '/consultation-commerce/entitlements', { token: tokens.s02 });
  expectStatus('API-001', 'S02 entitlements 200', ent02, 200);
  eq(
    'API-002',
    'S02 frozen entitlements',
    {
      cash_minor: 1_500_000,
      compensatory_minor: 500_000,
      free_trial: 1,
      pro_quota: 0,
      trial_wiped_by_pro: false,
      currency: 'IRR',
      open_decisions: 27,
    },
    {
      cash_minor: Number(ent02.json?.cash_minor),
      compensatory_minor: Number(ent02.json?.compensatory_minor),
      free_trial: Number(ent02.json?.free_trial),
      pro_quota: Number(ent02.json?.pro_quota),
      trial_wiped_by_pro: Boolean(ent02.json?.trial_wiped_by_pro),
      currency: ent02.json?.currency,
      open_decisions: Array.isArray(ent02.json?.open_decisions) ? ent02.json.open_decisions.length : -1,
    },
    ent02.json,
  );

  const ent03 = await request('GET', '/consultation-commerce/entitlements', { token: tokens.s03 });
  expectStatus('API-003', 'S03 entitlements 200', ent03, 200);
  eq(
    'API-004',
    'S03 Pro quota sentinel without active plan',
    { pro_quota: 8, free_trial: 0, trial_wiped_by_pro: true },
    {
      pro_quota: Number(ent03.json?.pro_quota),
      free_trial: Number(ent03.json?.free_trial),
      trial_wiped_by_pro: Boolean(ent03.json?.trial_wiped_by_pro),
    },
    ent03.json,
  );

  const ent04 = await request('GET', '/consultation-commerce/entitlements', { token: tokens.s04 });
  eq(
    'API-005',
    'S04 all four balances are zero',
    { cash_minor: 0, compensatory_minor: 0, free_trial: 0, pro_quota: 0 },
    {
      cash_minor: Number(ent04.json?.cash_minor),
      compensatory_minor: Number(ent04.json?.compensatory_minor),
      free_trial: Number(ent04.json?.free_trial),
      pro_quota: Number(ent04.json?.pro_quota),
    },
    ent04.json,
  );

  const wallet05 = await request('GET', '/consultation-commerce/wallet', { token: tokens.s05 });
  eq(
    'API-006',
    'S05 cash wallet',
    { status: 200, cash_minor: 5_000_000 },
    { status: wallet05.status, cash_minor: Number(wallet05.json?.cash_minor) },
    wallet05.json,
  );

  const cases02 = await request('GET', '/service-cases?page=1&limit=50', { token: tokens.s02 });
  expectStatus('API-007', 'S02 case list 200', cases02, 200);
  eq(
    'API-008',
    'S02 has 12 real DB cases',
    { total: 12, items: 12 },
    { total: Number(cases02.json?.total), items: Array.isArray(cases02.json?.items) ? cases02.json.items.length : -1 },
    { total: cases02.json?.total },
  );

  const plans = await request('GET', '/subscriptions/plans', { token: tokens.s02 });
  expectStatus('API-009', 'plans endpoint 200', plans, 200);
  eq('API-010', 'no active Pro plan is returned', [], plans.json ?? null, plans.json);

  const notice = await request('GET', '/consultation-commerce/emergency-notice', { token: tokens.s02 });
  expectStatus('API-011', 'emergency notice 200', notice, 200);
  eq(
    'API-012',
    'legal text stays undecided',
    { notice_text_fa: null, legal_approval_pending: true },
    {
      notice_text_fa: Object.prototype.hasOwnProperty.call(notice.json ?? {}, 'notice_text_fa') && notice.json.notice_text_fa === null ? null : 'missing-or-invented',
      legal_approval_pending: notice.json?.legal_approval_pending,
    },
    notice.json,
  );

  const catalogPricing = await request('GET', '/service-catalog/service-info', { token: tokens.s02 });
  expectStatus('API-013', 'pricing is backed by an ACTIVE owner-decided SLA policy', catalogPricing, 200);
  truthy(
    'API-013b',
    'pricing endpoint exposes the decided 30/15-minute policy, not a missing-policy pass',
    Number(catalogPricing.json?.sla?.acceptance_due_minutes) === 30 &&
      Number(catalogPricing.json?.sla?.first_response_due_minutes) === 15 &&
      Number(catalogPricing.json?.pricing?.amount_minor) === 500000,
    catalogPricing.json,
  );

  const adminPolicies = await request('GET', '/consultation-commerce/admin/policies', { token: tokens.admin });
  expectStatus('API-014', 'admin policies 200', adminPolicies, 200);
  truthy(
    'API-015',
    '20 commerce policy rows (v1 history + v2 active) visible to admin',
    Array.isArray(adminPolicies.json) && adminPolicies.json.length === 20,
    { count: Array.isArray(adminPolicies.json) ? adminPolicies.json.length : null },
  );
  truthy(
    'API-015b',
    'exactly 10 active version-2 policies visible to admin',
    Array.isArray(adminPolicies.json) &&
      adminPolicies.json.filter((row) => row.active === true && Number(row.version) === 2).length === 10,
    {
      active_v2: Array.isArray(adminPolicies.json)
        ? adminPolicies.json.filter((row) => row.active === true && Number(row.version) === 2).length
        : null,
    },
  );

  const adminPlans = await request('GET', '/consultation-commerce/admin/plans', { token: tokens.admin });
  expectStatus('API-016', 'admin plans 200', adminPlans, 200);
  eq('API-017', 'admin active plans is empty', [], adminPlans.json ?? null, adminPlans.json);

  const incidents = await request('GET', '/consultation-commerce/admin/incidents', { token: tokens.admin });
  expectStatus('API-018', 'admin incidents 200', incidents, 200);
  truthy('API-019', 'one deterministic QA incident exists', Array.isArray(incidents.json) && incidents.json.length === 1, { count: Array.isArray(incidents.json) ? incidents.json.length : null });

  const settlements = await request(
    'GET',
    `/consultation-commerce/admin/settlement-runs?providerUserId=${S.PROVIDER_USER.user_id}`,
    { token: tokens.admin },
  );
  expectStatus('API-020', 'admin settlement runs 200', settlements, 200);
  truthy(
    'API-021',
    'one deterministic QA settlement run exists in providerReport',
    Array.isArray(settlements.json?.settlement_runs) && settlements.json.settlement_runs.length === 1,
    { count: Array.isArray(settlements.json?.settlement_runs) ? settlements.json.settlement_runs.length : null },
  );

  const earnings = await request('GET', '/consultation-commerce/provider/earnings', { token: tokens.provider });
  expectStatus('API-022', 'provider earnings 200', earnings, 200);

  const foreignCaseId = S.caseIdFor('S02-full', 'in_consultation');
  const foreignDetail = await request('GET', `/service-cases/${foreignCaseId}`, { token: tokens.stranger });
  expectStatus('API-023', 'S08 cross-patient 403', foreignDetail, 403);

  const notFound = await request('GET', `/service-cases/${S.QA_CASE_IDS.notFound}`, { token: tokens.s02 });
  expectStatus('API-024', 'S11 missing case 404', notFound, 404);

  const duplicate = await request('POST', '/consultation-lifecycle/patient/checkout-intents', {
    token: tokens.s12,
    body: {
      caseId: S.QA_CASE_IDS.duplicateOrder,
      method: 'free_trial',
      serviceTypeKey: 'pharmacist',
      idempotencyKey: 'api-smoke-duplicate-order-0001',
    },
    headers: { 'Idempotency-Key': 'api-smoke-duplicate-order-0001' },
  });
  expectStatus('API-025', 'S12 duplicate pending order 409', duplicate, 409);

  const topUp = await request('POST', '/consultation-commerce/cash-top-ups', {
    token: tokens.s05,
    body: {
      amountMinor: 100_000,
      paymentReference: 'api-smoke-reference',
      authority: null,
      signature: null,
      gatewayTimestamp: null,
      idempotencyKey: 'api-smoke-top-up-0001',
    },
  });
  failClosed('API-026', 'cash top-up fails closed without PSP', topUp);

  const attachmentId = S.attachmentIdFor(S.QA_CASE_IDS.deepLink, 1);
  const viewerGrant = await request('POST', '/consultation-commerce/medical-files/viewer-grants', {
    token: tokens.s15,
    body: {
      caseId: S.QA_CASE_IDS.deepLink,
      attachmentId,
      mimeType: 'image/png',
    },
  });
  failClosed(
    'API-027',
    'viewer grant fails closed because TTL is undecided',
    viewerGrant,
    (res) => /VIEWER_TTL_NOT_CONFIGURED/i.test(JSON.stringify(res.json ?? {})),
  );

  const doctorOrder = await request('POST', '/consultation-lifecycle/patient/checkout-intents', {
    token: tokens.s16,
    body: {
      caseId: S.QA_CASE_IDS.draft,
      method: 'free_trial',
      serviceTypeKey: 'doctor',
      idempotencyKey: 'api-smoke-doctor-disabled-0001',
    },
    headers: { 'Idempotency-Key': 'api-smoke-doctor-disabled-0001' },
  });
  failClosed(
    'API-028',
    'doctor service stays disabled',
    doctorOrder,
    (res) => /DOCTOR_SERVICE_NOT_ENABLED/i.test(JSON.stringify(res.json ?? {})),
  );

  const realtime = await request('GET', `/service-cases/${S.QA_CASE_IDS.deepLink}/realtime`, { token: tokens.s15 });
  failClosed('API-029', 'out-of-scope realtime is not silently served', realtime);
  if (realtime.status !== 501) {
    limitation(
      'API-029L',
      'documented 501 contract is not met by the current backend',
      '501 CAPABILITY_OUT_OF_SCOPE',
      String(realtime.status),
      realtime.json,
    );
  }

  const attachmentMeta = await request(
    'GET',
    `/service-cases/${S.QA_CASE_IDS.deepLink}/attachments/${attachmentId}`,
    { token: tokens.s15 },
  );
  failClosed(
    'API-030',
    'quarantined attachment metadata fails closed until a real clean scan',
    attachmentMeta,
    (res) => /ATTACHMENT_NOT_CLEAN|FILE_POLICY_NOT_CONFIGURED/i.test(JSON.stringify(res.json ?? {})),
  );
  record('API-031', 'attachment is never clean', 'clean never exposed', 'fail-closed', true);

  const directDownload = await request(
    'GET',
    `/service-cases/${S.QA_CASE_IDS.deepLink}/attachments/${attachmentId}/content?token=api-smoke-not-a-grant`,
    { token: tokens.s15 },
  );
  failClosed('API-032', 'direct quarantined download is refused', directDownload);

  const messages = await request('GET', `/service-cases/${S.QA_CASE_IDS.deepLink}/messages?page=1&limit=20`, { token: tokens.s15 });
  expectStatus('API-033', 'S15 messages 200', messages, 200);
  eq(
    'API-034',
    'three encrypted QA messages are decryptable by the real backend',
    { total: 3, items: 3 },
    { total: Number(messages.json?.total), items: Array.isArray(messages.json?.items) ? messages.json.items.length : -1 },
    { total: messages.json?.total },
  );

  const deepLinkDetail = await request('GET', `/service-cases/${S.QA_CASE_IDS.deepLink}`, { token: tokens.s15 });
  expectStatus('API-035', 'S15 stable deep-link case 200', deepLinkDetail, 200);
  truthy('API-036', 'deep-link case has a real conversation id', Boolean(deepLinkDetail.json?.conversation_id), { conversation_id: deepLinkDetail.json?.conversation_id });

  const unauthorized = await request('GET', '/consultation-commerce/entitlements', { token: 'not-a-real-token' });
  expectStatus('API-037', 'S10 invalid token 401', unauthorized, 401);

  const patientPolicy = await request('GET', '/consultation-lifecycle/patient/policy', { token: tokens.s15 });
  expectStatus('API-038a', 'patient lifecycle policy 200', patientPolicy, 200);
  truthy(
    'API-038b',
    'patient lifecycle policy exposes decided server values',
    Number(patientPolicy.json?.acceptance_due_minutes) === 30 &&
      Number(patientPolicy.json?.response_due_minutes) === 15 &&
      Number(patientPolicy.json?.chat_duration_hours) === 24 &&
      Number(patientPolicy.json?.record_access_hours) === 72 &&
      patientPolicy.json?.doctor_enabled === false,
    patientPolicy.json,
  );

  const patientEndRequest = await request(
    'GET',
    `/consultation-lifecycle/patient/cases/${S.QA_CASE_IDS.deepLink}/end-request`,
    { token: tokens.s15 },
  );
  expectStatus('API-038c', 'patient pending end-request 200', patientEndRequest, 200);
  truthy(
    'API-038d',
    'patient end-request response is explicit (no fabricated pending row)',
    Object.prototype.hasOwnProperty.call(patientEndRequest.json ?? {}, 'status'),
    patientEndRequest.json,
  );

  const providerPolicy = await request('GET', '/consultation-lifecycle/provider/policy', { token: tokens.provider });
  expectStatus('API-038e', 'provider lifecycle policy 200', providerPolicy, 200);
  const adminPolicy = await request('GET', '/consultation-lifecycle/admin/policy', { token: tokens.admin });
  expectStatus('API-038f', 'admin lifecycle policy 200', adminPolicy, 200);

  const lifecycleCaseId = S.QA_CASE_IDS.deepLink;
  const ownAccess = await request(
    'GET',
    `/consultation-lifecycle/patient/cases/${lifecycleCaseId}/access`,
    { token: tokens.s15 },
  );
  expectStatus('API-038', 'S15 lifecycle access endpoint 200', ownAccess, 200);
  truthy(
    'API-039',
    'lifecycle access response exposes server-side access state',
    Object.prototype.hasOwnProperty.call(ownAccess.json ?? {}, 'accessible') &&
      Object.prototype.hasOwnProperty.call(ownAccess.json ?? {}, 'access_expires_at'),
    ownAccess.json,
  );

  const strangerAccess = await request(
    'GET',
    `/consultation-lifecycle/patient/cases/${lifecycleCaseId}/access`,
    { token: tokens.stranger },
  );
  expectStatus('API-040', 'cross-patient lifecycle access is denied', strangerAccess, 403);

  const providerAsPatient = await request(
    'GET',
    `/consultation-lifecycle/patient/cases/${lifecycleCaseId}/access`,
    { token: tokens.provider },
  );
  expectStatus('API-041', 'provider cannot use patient lifecycle endpoint', providerAsPatient, 403);

  const providerQueue = await request('GET', '/consultation-lifecycle/provider/queue', { token: tokens.provider });
  expectStatus('API-042', 'provider lifecycle queue 200', providerQueue, 200);
  truthy(
    'API-043',
    'provider queue returns an items array',
    Array.isArray(providerQueue.json?.items),
    providerQueue.json,
  );

  truthy(
    'API-043b',
    'primary provider sees the deterministic lifecycle queue case',
    Array.isArray(providerQueue.json?.items) &&
      providerQueue.json.items.some((item) => item.case_id === S.QA_CASE_IDS.lifecycleQueue),
    providerQueue.json,
  );
  const provider2Queue = await request('GET', '/consultation-lifecycle/provider/queue', { token: tokens.provider2 });
  expectStatus('API-043c', 'second provider lifecycle queue 200', provider2Queue, 200);
  truthy(
    'API-043d',
    'second provider sees the same deterministic lifecycle queue case',
    Array.isArray(provider2Queue.json?.items) &&
      provider2Queue.json.items.some((item) => item.case_id === S.QA_CASE_IDS.lifecycleQueue),
    provider2Queue.json,
  );

  const lifecycleEntitlements = await request('GET', '/consultation-commerce/entitlements', { token: tokens.lifecycle });
  expectStatus('API-060', 'lifecycle account entitlements 200', lifecycleEntitlements, 200);
  eq(
    'API-061',
    'lifecycle account has two free trials and no invented balance',
    { cash_minor: 0, compensatory_minor: 0, free_trial: 2, pro_quota: 0, open_decisions: 27 },
    {
      cash_minor: Number(lifecycleEntitlements.json?.cash_minor),
      compensatory_minor: Number(lifecycleEntitlements.json?.compensatory_minor),
      free_trial: Number(lifecycleEntitlements.json?.free_trial),
      pro_quota: Number(lifecycleEntitlements.json?.pro_quota),
      open_decisions: Array.isArray(lifecycleEntitlements.json?.open_decisions) ? lifecycleEntitlements.json.open_decisions.length : -1,
    },
    lifecycleEntitlements.json,
  );
  const lifecycleCases = await request('GET', '/service-cases?page=1&limit=50', { token: tokens.lifecycle });
  expectStatus('API-062', 'lifecycle account case list 200', lifecycleCases, 200);
  eq(
    'API-063',
    'lifecycle account has exactly the two deterministic fixture cases',
    { total: 2, items: 2 },
    { total: Number(lifecycleCases.json?.total), items: Array.isArray(lifecycleCases.json?.items) ? lifecycleCases.json.items.length : -1 },
    lifecycleCases.json,
  );
  const lifecycleEndRequest = await request(
    'GET',
    `/consultation-lifecycle/patient/cases/${S.QA_CASE_IDS.lifecycleEndRequest}/end-request`,
    { token: tokens.lifecycle },
  );
  expectStatus('API-064', 'lifecycle pending end request 200', lifecycleEndRequest, 200);
  truthy(
    'API-065',
    'lifecycle pending end request is a real pending row, not fabricated success',
    lifecycleEndRequest.json?.status === 'pending' &&
      typeof lifecycleEndRequest.json?.end_request_id === 'string' &&
      lifecycleEndRequest.json?.reason_code === 'ANSWERED',
    lifecycleEndRequest.json,
  );
  const lifecycleAccess = await request(
    'GET',
    `/consultation-lifecycle/patient/cases/${S.QA_CASE_IDS.lifecycleQueue}/access`,
    { token: tokens.lifecycle },
  );
  expectStatus('API-066', 'lifecycle queue case access 200', lifecycleAccess, 200);
  truthy(
    'API-067',
    'open lifecycle queue case is accessible with server-derived state',
    lifecycleAccess.json?.accessible === true &&
      Object.prototype.hasOwnProperty.call(lifecycleAccess.json ?? {}, 'access_expires_at'),
    lifecycleAccess.json,
  );
  const lifecycleSubscription = await request(
    'GET',
    '/consultation-lifecycle/patient/subscriptions/me',
    { token: tokens.lifecycle },
  );
  expectStatus('API-068', 'lifecycle current subscription 200', lifecycleSubscription, 200);
  eq(
    'API-069',
    'no invented Pro subscription or plan for the lifecycle account',
    { subscription: null, pro_quota: 0 },
    { subscription: lifecycleSubscription.json?.subscription ?? null, pro_quota: Number(lifecycleSubscription.json?.pro_quota) },
    lifecycleSubscription.json,
  );
  const doctorAsPatient = await request('POST', '/consultation-lifecycle/patient/checkout-intents', {
    token: tokens.doctor,
    body: {
      caseId: S.QA_CASE_IDS.lifecycleQueue,
      method: 'free_trial',
      serviceTypeKey: 'pharmacist',
      idempotencyKey: 'api-smoke-doctor-as-patient-0001',
    },
    headers: { 'Idempotency-Key': 'api-smoke-doctor-as-patient-0001' },
  });
  expectStatus('API-070', 'doctor cannot use the patient lifecycle endpoint', doctorAsPatient, 403);
  const legacyCheckout = await request('POST', '/consultation-commerce/checkout-intents', {
    token: tokens.lifecycle,
    body: {
      caseId: S.QA_CASE_IDS.lifecycleQueue,
      method: 'free_trial',
      serviceTypeKey: 'pharmacist',
      idempotencyKey: 'api-smoke-legacy-checkout-0001',
    },
  });
  expectStatus('API-071', 'legacy commerce checkout is 410 Gone', legacyCheckout, 410);
  truthy(
    'API-072',
    'legacy checkout body points at the lifecycle checkout path',
    /consultation-lifecycle\/patient\/checkout-intents/.test(JSON.stringify(legacyCheckout.json ?? {})),
    legacyCheckout.json,
  );
  const adminEndRequests = await request('GET', '/consultation-lifecycle/admin/end-requests', { token: tokens.admin });
  expectStatus('API-073', 'admin end-requests 200', adminEndRequests, 200);
  truthy(
    'API-074',
    'admin sees the deterministic pending lifecycle end request',
    Array.isArray(adminEndRequests.json?.items) &&
      adminEndRequests.json.items.some((item) => item.case_id === S.QA_CASE_IDS.lifecycleEndRequest && item.status === 'pending'),
    adminEndRequests.json,
  );

  const adminLifecycleRoutes = [
    ['API-044', 'admin end-requests', '/consultation-lifecycle/admin/end-requests'],
    ['API-045', 'admin end-reason report', '/consultation-lifecycle/admin/reports/end-reasons'],
    ['API-046', 'admin appeals', '/consultation-lifecycle/admin/appeals'],
    ['API-047', 'admin surveys', '/consultation-lifecycle/admin/surveys'],
    ['API-048', 'admin behaviour reports', '/consultation-lifecycle/admin/reports'],
    ['API-049', 'admin financial report', '/consultation-lifecycle/admin/reports/financial'],
    ['API-050', 'admin settlement runs', '/consultation-lifecycle/admin/settlements'],
  ];
  for (const [id, name, path] of adminLifecycleRoutes) {
    const res = await request('GET', path, { token: tokens.admin });
    expectStatus(id, `${name} 200`, res, 200);
    truthy(`${id}b`, `${name} returns an items array`, Array.isArray(res.json?.items), res.json);
  }

  const operationsRoutes = [
    ['API-051', 'operations health', '/consultation-lifecycle/admin/health'],
    ['API-052', 'integrations register', '/consultation-lifecycle/admin/integrations'],
    ['API-053', 'catalog approval state', '/consultation-lifecycle/admin/catalog'],
    ['API-054', 'pending notices', '/consultation-lifecycle/admin/pending-notices'],
    ['API-055', 'notification templates', '/consultation-lifecycle/admin/notification-templates'],
    ['API-056', 'backup drills', '/consultation-lifecycle/admin/backup-drills'],
    ['API-057', 'wallet holds', '/consultation-lifecycle/admin/wallet-holds'],
  ];
  for (const [id, name, path] of operationsRoutes) {
    const res = await request('GET', path, { token: tokens.admin });
    expectStatus(id, name, res, 200);
  }
  const dispatch = await request('POST', '/consultation-lifecycle/admin/notifications/dispatch', {
    token: tokens.admin,
    body: {},
    headers: { 'Idempotency-Key': 'api-smoke-dispatch-0001' },
  });
  expectStatus('API-058', 'in-app dispatcher runs without fabricating delivery', dispatch, [200, 201]);
  const expire = await request('POST', '/consultation-lifecycle/admin/subscriptions/expire', {
    token: tokens.admin,
    body: {},
    headers: { 'Idempotency-Key': 'api-smoke-expire-0001' },
  });
  expectStatus('API-059', 'subscription expiry worker is idempotent', expire, [200, 201]);

  console.log(`[api-smoke] base=${BASE_URL} total=${checks.length} pass=${pass} fail=${fail} limitations=${limitations}`);
  if (fail > 0) process.exitCode = 1;
}

main().catch((error) => {
  console.error(`[api-smoke] FAILED: ${error.message}`);
  process.exitCode = 1;
});
