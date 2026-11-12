/* F-003 real HTTP/JWT/PostgreSQL acceptance: canonical authority, scoped
 * consent, exactly-one-winner acceptance, and revoke-wins transaction race.
 * Local synthetic consultation-commerce seed DB only. No production data. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { randomBytes, randomUUID } = require('node:crypto');
const { Client } = require('pg');
const sharp = require('sharp');

const BASE = 'http://127.0.0.1:3100';
const DB = {
  host: process.env.DB_HOST || '127.0.0.1',
  port: Number(process.env.DB_PORT || 55432),
  user: process.env.DB_USERNAME || 'user',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'yara_consultation_qa_f5closure',
};
const EVIDENCE = '/home/user/yara-care-phase-0/final-closure-2026-11-09/evidence';
const checks = [];
const pass = (label) => { checks.push(label); console.log('PASS ' + label); };
const suffix = randomBytes(5).toString('hex');

async function request(method, path, { token, body, headers = {} } = {}) {
  const response = await fetch(BASE + path, {
    method,
    headers: {
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });
  const text = await response.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = { raw: '[non-json]' }; }
  return { status: response.status, json, text };
}

async function login(email, password) {
  const response = await request('POST', '/auth/login', { body: { email, password } });
  assert.equal(response.status, 200, `login failed ${email}: ${response.text}`);
  assert.ok(response.json?.access_token);
  return response.json.access_token;
}

async function upload(token, dimension, version, color) {
  const bytes = await sharp({ create: { width: 120, height: 80, channels: 3, background: color } }).png().toBuffer();
  const form = new FormData();
  form.append('file', new Blob([bytes], { type: 'image/png' }), 'synthetic.png');
  const response = await fetch(`${BASE}/provider-registration/me/documents/${dimension}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'If-Match': String(version) },
    body: form,
    signal: AbortSignal.timeout(20_000),
  });
  const text = await response.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = { raw: '[non-json]' }; }
  assert.ok([200, 201].includes(response.status), `${dimension} upload ${response.status}: ${text}`);
  return json;
}

async function main() {
  const S = await import('./consultation-commerce-db-state.mjs');
  const { hashPassword } = await import('./lib.mjs');
  const owner = new Client(DB);
  const monitor = new Client(DB);
  await owner.connect(); await monitor.connect();

  const migration2009 = Number((await owner.query('SELECT count(*)::int n FROM typeorm_migrations WHERE timestamp=1799900002009')).rows[0].n);
  assert.equal(migration2009, 0);
  const privileged = (await owner.query("SELECT rolsuper,rolbypassrls FROM pg_roles WHERE rolname='yara_completion_runtime'")).rows[0];
  assert.equal(privileged.rolsuper, false); assert.equal(privileged.rolbypassrls, false);
  pass('F003 synthetic DB uses nonowner NOBYPASSRLS runtime and migration 2009 is unapplied');

  const password = S.QA_PASSWORD_FALLBACK;
  const { salt, password_hash: passwordHash } = await hashPassword(password);
  const superAdminId = randomUUID();
  const superAdminEmail = `phase1-super-${suffix}@${S.QA_EMAIL_DOMAIN}`;
  const superAdminPhone = `+98997${suffix.replace(/[a-f]/g, '7')}`;
  await owner.query(
    `INSERT INTO auth.users
      (user_id,email,phone_number,password_hash,salt,role,status,onboarding_completed,
       terms_accepted_at,terms_version,preferred_language,timezone,must_change_password,
       invited_by,first_name,last_name,failed_login_count,password_changed_at)
     VALUES ($1,$2,$3,$4,$5,'super_admin','active',true,now(),'qa-1','fa','Asia/Tehran',false,NULL,'SUPER','ADMIN',0,NULL)`,
    [superAdminId, superAdminEmail, superAdminPhone, passwordHash, salt],
  );
  const adminToken = await login(superAdminEmail, password);
  const provider1Token = await login(S.PROVIDER_USER.email, password);
  const provider2Token = await login(S.PROVIDER2_USER.email, password);
  const patientToken = await login(S.QA_LIFECYCLE_USER.email, password);

  const codes = new Set(JSON.parse(fs.readFileSync(`${EVIDENCE}/route-inventory.json`, 'utf8')).routes.flatMap((r) => r.permissions ?? []));
  for (const code of codes) {
    await owner.query('INSERT INTO auth.permissions(code,description) VALUES($1,$1) ON CONFLICT(code) DO NOTHING', [code]);
    for (const role of ['pharmacist', 'super_admin']) {
      await owner.query('INSERT INTO auth.role_permissions(role,permission_id) SELECT $2,permission_id FROM auth.permissions WHERE code=$1 ON CONFLICT DO NOTHING', [code, role]);
    }
  }
  const policies = await request('POST', '/admin/provider-reviews/policies', {
    token: adminToken,
    body: { approval_reference: 'SYNTHETIC CURRENT PRODUCT DECISIONS — NOT LEGAL OR CLINICAL APPROVAL' },
  });
  assert.ok([200, 201].includes(policies.status), policies.text);
  pass('current user product policies recorded by a real superadmin; no legal or clinical source invented');

  const [caseRow] = (await owner.query(
    `SELECT c.case_id,c.service_type_id,c.patient_user_id,c.domain,c.status,c.acceptance_due_at
       FROM service_case.service_cases c WHERE c.case_number=$1`,
    [S.LIFECYCLE_FIXTURES.queue_case_number],
  )).rows;
  assert.ok(caseRow?.case_id && caseRow?.service_type_id);
  assert.equal(caseRow.status, 'awaiting_assignment');
  await owner.query(
    "UPDATE service_case.service_types SET active=true,approval_status='product_approved',validation_status='validated' WHERE service_type_id=$1",
    [caseRow.service_type_id],
  );

  const providers = [
    { id: S.PROVIDER_USER.user_id, token: provider1Token, license: `F003-P1-${suffix}` },
    { id: S.PROVIDER2_USER.user_id, token: provider2Token, license: `F003-P2-${suffix}` },
  ];
  const credentialImage = (await sharp({ create: { width: 120, height: 80, channels: 3, background: 'green' } }).png().toBuffer()).toString('base64');
  for (const provider of providers) {
    const [{ provider_profile_id: profileId }] = (await owner.query('SELECT provider_profile_id FROM pharmacist_services.provider_profiles WHERE user_id=$1', [provider.id])).rows;
    assert.ok(profileId);
    const credential = await request('POST', `/pharmacist-services/admin/pharmacists/${profileId}/credentials`, {
      token: adminToken,
      body: { credentialType: 'SYNTHETIC F003 CREDENTIAL', declaredMimeType: 'image/png', contentBase64: credentialImage },
    });
    assert.ok([200, 201].includes(credential.status), `legacy credential create ${credential.status}: ${credential.text}`);
    const verified = await request('POST', `/pharmacist-services/admin/pharmacists/${profileId}/credentials/${credential.json.credential_id}/verify`, { token: adminToken, body: {} });
    assert.equal(verified.status, 200, `legacy credential verify ${verified.status}: ${verified.text}`);
    const profile = await request('PATCH', `/pharmacist-services/admin/pharmacists/${profileId}`, { token: adminToken, body: { status: 'verified', acceptingCases: true } });
    assert.equal(profile.status, 200, `legacy profile ${profile.status}: ${profile.text}`);
    await owner.query(
      "INSERT INTO auth.provider_registration_channels(user_id,provider_type,channel) VALUES($1,'pharmacist','panel') ON CONFLICT(user_id) DO NOTHING",
      [provider.id],
    );
    let application = await request('POST', '/provider-registration/me', { token: provider.token, body: {} });
    assert.ok([200, 201].includes(application.status), application.text);
    let app = application.json;
    const docs = {};
    for (const [dimension, color] of [['identity', 'red'], ['credential', 'blue']]) {
      const uploaded = await upload(provider.token, dimension, app.version, color);
      app.version = uploaded.version;
      docs[dimension] = uploaded.document.document_id;
    }
    const draft = {
      first_name: 'SYNTHETIC', last_name: 'PROVIDER', license_number: provider.license,
      claims: [
        { dimension: 'identity', value: 'Synthetic identity', document_ids: [docs.identity] },
        { dimension: 'credential', value: 'Synthetic credential', document_ids: [docs.credential] },
        { dimension: 'practice_location', value: 'Synthetic private location', document_ids: [] },
      ],
    };
    let saved = await request('PATCH', '/provider-registration/me', { token: provider.token, body: { expected_version: app.version, draft } });
    assert.equal(saved.status, 200, saved.text); app = saved.json;
    let submitted = await request('POST', '/provider-registration/me/submit', { token: provider.token, body: { expected_version: app.version } });
    assert.ok([200, 201].includes(submitted.status), submitted.text); app = submitted.json;
    provider.applicationId = app.application_id;
    const decisionPath = `/admin/provider-reviews/${app.application_id}/decisions`;
    let reviewed = await request('POST', decisionPath, { token: adminToken, body: { expected_version: app.version, state: 'UNDER_REVIEW', reason: 'Synthetic review start', evidence_source: 'Synthetic private evidence' } });
    assert.ok([200, 201].includes(reviewed.status), reviewed.text); app = reviewed.json;
    const detail = await request('GET', `/admin/provider-reviews/${app.application_id}`, { token: adminToken });
    assert.equal(detail.status, 200, detail.text);
    const validFrom = new Date(Date.now() - 86400000).toISOString();
    const decisions = detail.json.claims.map((claim) => ({
      claim_id: claim.claim_id,
      expected_version: claim.version,
      status: claim.dimension === 'practice_location' ? 'self_declared' : 'verified',
      ...(claim.dimension === 'practice_location' ? {} : { valid_from: validFrom }),
    }));
    const approved = await request('POST', decisionPath, {
      token: adminToken,
      body: { expected_version: app.version, state: 'APPROVED', reason: 'Synthetic independent approval', evidence_source: 'Synthetic evidence inspected', claim_decisions: decisions },
    });
    assert.ok([200, 201].includes(approved.status), approved.text);
    const current = await request('GET', `/admin/provider-reviews/${app.application_id}`, { token: adminToken });
    provider.verifiedClaims = current.json.claims.filter((c) => c.status === 'verified').map((c) => c.claim_id);
  }
  pass('two distinct PANEL-registered pharmacists receive independent canonical application, claim and final approval records');

  const requirement = await request('POST', '/admin/provider-services/requirements', {
    token: adminToken,
    body: {
      expected_version: 0, service_type_id: caseRow.service_type_id, provider_type: 'pharmacist',
      description: 'Synthetic F003 requirement', required_entry_ids: [], consultation_mode: 'synthetic-only',
      prerequisites: [], safety_reference: 'SYNTHETIC SAFETY ONLY', source_reference: 'SYNTHETIC TEST — NOT OFFICIAL',
      status: 'active', reason: 'Synthetic attributed requirement',
    },
  });
  assert.ok([200, 201].includes(requirement.status), requirement.text);
  for (const provider of providers) {
    const authorization = await request('POST', `/admin/provider-services/authorizations/${provider.applicationId}`, {
      token: adminToken,
      body: {
        expected_version: 0, service_type_id: caseRow.service_type_id,
        requirement_version: requirement.json.version, status: 'authorized',
        claim_ids: provider.verifiedClaims, reason: 'Synthetic linked service grant without invented expiry',
      },
    });
    assert.ok([200, 201].includes(authorization.status), authorization.text);
    const eligible = (await owner.query('SELECT user_profiles.provider_is_eligible($1,$2) allowed', [provider.id, caseRow.service_type_id])).rows[0].allowed;
    assert.equal(eligible, true);
  }
  pass('both providers have current service-specific canonical authorization linked to reviewed evidence, with no invented expiry');

  const policyVersion = `F003-${suffix}`;
  const consentConfig = {
    policy_version: policyVersion,
    clinical_operation_scopes: { question: 'synthetic_question_scope', messages: 'case_messaging', attachments: 'synthetic_attachment_scope' },
    approved_purposes: { synthetic_f003: { text_version: 'synthetic_text_v1', scopes: ['synthetic_question_scope', 'case_messaging', 'synthetic_attachment_scope'] } },
  };
  await owner.query("UPDATE service_case.service_policies SET active=false WHERE key='consent' AND active=true AND domain=$1", [caseRow.domain]);
  const version = Number((await owner.query("SELECT COALESCE(max(version),0)+1 version FROM service_case.service_policies WHERE domain=$1 AND key='consent'", [caseRow.domain])).rows[0].version);
  await owner.query(
    `INSERT INTO service_case.service_policies(domain,key,version,config,active,approval_status,validation_status)
     VALUES($1,'consent',$2,$3,true,'engineering_validated','validated')`,
    [caseRow.domain, version, JSON.stringify(consentConfig)],
  );

  async function grantConsent(caseId, patientId) {
    await owner.query(
      `INSERT INTO service_case.case_consents
        (case_id,patient_user_id,purpose,scopes,policy_version,status,granted_at,expires_at,
         consent_text_version,approved_purpose_version,approval_status,source)
       VALUES($1,$2,'synthetic_f003',$3,$4,'granted',now(),now()+interval '20 minutes',
         'synthetic_text_v1',$4,'engineering_validated','patient_api')`,
      [caseId, patientId, consentConfig.approved_purposes.synthetic_f003.scopes, policyVersion],
    );
  }
  await grantConsent(caseRow.case_id, caseRow.patient_user_id);
  pass('case-scoped synthetic consent with operation scopes exists before provider acceptance');

  const acceptPath = `/consultation-lifecycle/provider/cases/${caseRow.case_id}/accept`;
  const concurrent = await Promise.all([
    request('POST', acceptPath, { token: provider1Token, body: {}, headers: { 'Idempotency-Key': `f003-${suffix}-1` } }),
    request('POST', acceptPath, { token: provider2Token, body: {}, headers: { 'Idempotency-Key': `f003-${suffix}-2` } }),
  ]);
  const winners = concurrent.filter((r) => [200, 201].includes(r.status));
  const losers = concurrent.filter((r) => ![200, 201].includes(r.status));
  assert.equal(winners.length, 1, JSON.stringify(concurrent.map((r) => ({ status: r.status, text: r.text.slice(0, 600) }))));
  assert.equal(losers.length, 1);
  assert.ok([403, 409].includes(losers[0].status), `unexpected loser ${losers[0].status} ${losers[0].text}`);
  const acceptedOffers = Number((await owner.query("SELECT count(*)::int n FROM pharmacist_services.assignment_offers WHERE case_id=$1 AND status='accepted'", [caseRow.case_id])).rows[0].n);
  assert.equal(acceptedOffers, 1);
  pass('F003 concurrent acceptance with two canonical providers commits exactly one winner and one accepted offer');

  const key = `f003-revoke-${suffix}`;
  const created = await request('POST', '/service-cases', {
    token: patientToken,
    body: { serviceTypeKey: 'text_consultation', question: 'SYNTHETIC_F003_QUESTION', priority: 'standard' },
    headers: { 'Idempotency-Key': `${key}-case` },
  });
  assert.ok([200, 201].includes(created.status), created.text);
  const caseId = created.json?.case_id;
  assert.ok(caseId);
  const submitted = await request('POST', `/service-cases/${caseId}/submit`, { token: patientToken, body: {}, headers: { 'Idempotency-Key': `${key}-submit` } });
  assert.equal(submitted.status, 200, submitted.text);
  const pending = await request('POST', '/consultation-lifecycle/patient/checkout-intents', {
    token: patientToken,
    body: { caseId, method: 'free_trial', serviceTypeKey: 'pharmacist', idempotencyKey: `${key}-order` },
    headers: { 'Idempotency-Key': `${key}-order` },
  });
  assert.ok([200, 201].includes(pending.status), pending.text);
  assert.equal(pending.json?.status, 'pending_acceptance');
  const [secondCase] = (await owner.query('SELECT case_id,service_type_id,patient_user_id,domain,status FROM service_case.service_cases WHERE case_id=$1', [caseId])).rows;
  assert.equal(secondCase.status, 'awaiting_assignment');
  await grantConsent(secondCase.case_id, secondCase.patient_user_id);
  pass('second real pending case and uncharged pending order created through patient HTTP APIs with current scoped consent');

  const lock = new Client(DB); await lock.connect();
  await lock.query('BEGIN');
  await lock.query(
    "SELECT set_config('app.user_id',$1,true),set_config('app.rls_actor_role','super_admin',true),set_config('app.rls_permissions','provider.authorization.manage',true),set_config('app.rls_service','',true)",
    [superAdminId],
  );
  await lock.query(
    "UPDATE user_profiles.provider_service_authorizations SET status='revoked',version=version+1,approved_by=$3 WHERE user_id=$1 AND service_type_id=$2",
    [providers[0].id, secondCase.service_type_id, superAdminId],
  );
  const backendPid = Number((await lock.query('SELECT pg_backend_pid() pid')).rows[0].pid);
  const acceptWhileRevoking = request('POST', `/consultation-lifecycle/provider/cases/${secondCase.case_id}/accept`, {
    token: provider1Token, body: {}, headers: { 'Idempotency-Key': `${key}-accept` },
  });
  await lock.query('SELECT pg_sleep(1)');
  let observed = false;
  const until = Date.now() + 6000;
  while (Date.now() < until) {
    const blocked = (await monitor.query('SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE $1=ANY(pg_blocking_pids(pid))) blocked', [backendPid])).rows[0].blocked;
    if (blocked) { observed = true; break; }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.equal(observed, true, 'acceptance did not serialize with service-authority revocation');
  await lock.query('COMMIT');
  await lock.end();
  const denied = await acceptWhileRevoking;
  assert.equal(denied.status, 403, `expected revoked authority denial, got ${denied.status}: ${denied.text}`);
  assert.match(denied.text, /CURRENT_SERVICE_AUTHORIZATION_REQUIRED|CURRENT_PROFESSIONAL_AUTHORITY_REQUIRED|CURRENT_CASE_SCOPED_CONSENT_REQUIRED/);
  const consumed = Number((await owner.query('SELECT count(*)::int n FROM consultation_commerce.trial_consumptions WHERE case_id=$1', [secondCase.case_id])).rows[0].n);
  const offers = Number((await owner.query("SELECT count(*)::int n FROM pharmacist_services.assignment_offers WHERE case_id=$1 AND status='accepted'", [secondCase.case_id])).rows[0].n);
  assert.equal(consumed, 0); assert.equal(offers, 0);
  pass('F003 revoke-wins PG lock race revalidates authority inside the acceptance transaction, denies stale accept and consumes no entitlement');

  const final = { status: 'PASS', checks: checks.length, labels: checks, scope: 'real HTTP/JWT/AppModule/PG acceptance concurrency and revocation on local synthetic seed', migration2009: 'NOT_APPLIED', syntheticOnly: true };
  fs.writeFileSync(`${EVIDENCE}/f003-acceptance-concurrency.json`, JSON.stringify(final, null, 2) + '\n');
  console.log(JSON.stringify(final, null, 2));
  await owner.end(); await monitor.end();
}
main().catch((error) => { console.error(error); process.exit(1); });
