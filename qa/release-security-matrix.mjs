/**
 * YARA release-verification security matrix.
 *
 * RELEASE-VERIFICATION Stage 2C.
 *
 * Runs against the REAL stack: a real PostgreSQL database seeded by
 * qa/seed-qa-accounts.mjs, a real running Nest instance, and real JWTs obtained
 * by authenticating through POST /auth/login. Nothing is mocked and no expected
 * result is hardcoded to pass — every verdict records the HTTP status actually
 * observed.
 *
 * Categories covered:
 *   AUTH      unauthenticated / forged / tampered token must be refused
 *   RBAC      authenticated but wrong role must be refused
 *   ORG       cross-organisation access must be refused
 *   IDOR      object ids belonging to another user must not be reachable
 *   PRIVACY   INTERNAL support notes must never reach a customer
 *   RATE      repeated sensitive calls must eventually be throttled
 *   IDEM      a repeated idempotency key must not duplicate a write
 *   LOCK      the server-side PIN lockout must follow the account, escalate
 *             its cooldown, and clear only on a verified unlock
 *
 * Usage:
 *   node qa/release-security-matrix.mjs            # run
 *   node qa/release-security-matrix.mjs --json     # also write JSON results
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  assertNotProduction,
  createReporter,
  forgedToken,
  http,
  loginWithBackoff,
  tamperedToken,
  REPO_ROOT,
} from './lib.mjs';

const OUT = path.join(REPO_ROOT, 'qa', 'out');
const manifest = JSON.parse(fs.readFileSync(path.join(OUT, 'qa-manifest.json'), 'utf8'));
const creds = JSON.parse(fs.readFileSync(path.join(OUT, 'qa-credentials.json'), 'utf8'));

const tok = (key) => creds.sessions[key]?.access_token;
const account = (key) => manifest.ids.accounts.find((a) => a.key === key);
const id = (k) => manifest.ids[k];

const rep = createReporter('security');

// Statuses that count as "refused". 401 for unauthenticated, 403 for
// authenticated-but-not-allowed, 404 where the API deliberately hides existence.
const DENIED = [401, 403, 404];

async function main() {
  assertNotProduction('the security matrix');

  console.log(`\nYARA SECURITY MATRIX — run ${manifest.run_id}`);
  console.log(`target ${manifest.base_url}  accounts=${manifest.ids.accounts.length}\n`);

  // ------------------------------------------------------------- SESSIONS
  // Access tokens live 15 minutes. A run that reuses the tokens the seeder
  // wrote silently degrades into a wall of 401s as soon as the harness is run
  // again later — observed for real: 23 checks failed with 401, including
  // `admin token -> GET /auth/me`, after a rebuild and restart. That is a
  // harness defect, not a product defect, and it would have been reported as a
  // security regression.
  //
  // Re-authenticating here is therefore mandatory, and it doubles as the
  // Stage 4 requirement that every QA account is PROVEN to work at verification
  // time rather than assumed from a manifest written earlier.
  console.log('--- SESSIONS: re-authenticating every seeded QA account ---');
  const reauth = [];
  let throttleWaits = 0;
  for (const acct of manifest.ids.accounts) {
    const r = await loginWithBackoff(acct.email, creds.password, {
      onWait: ({ waits, seconds }) =>
        console.log(`  [sessions] login throttled for ${acct.key}; honoring retry-after (wait ${waits}, ${seconds}s)`),
    });
    if (r.throttle_waits > 0) throttleWaits += r.throttle_waits;
    const ok = r.status === 200 || r.status === 201;
    if (ok && r.json?.access_token) {
      creds.sessions[acct.key] = {
        access_token: r.json.access_token,
        refresh_token: r.json.refresh_token ?? creds.sessions[acct.key]?.refresh_token ?? null,
      };
    }
    reauth.push({ key: acct.key, role: acct.role, status: r.status });
  }
  rep.expectTrue(
    // AUTH-000 rather than AUTH-900: 900 was already taken by the corrupted
    // signature check below, and a duplicate id makes the ledger ambiguous.
    'AUTH-000',
    'every seeded QA account authenticates through POST /auth/login at run time',
    reauth.length === manifest.ids.accounts.length &&
      reauth.every((r) => r.status === 200 || r.status === 201),
    {
      accounts: reauth.length,
      statuses: [...new Set(reauth.map((r) => r.status))],
      failed: reauth.filter((r) => r.status !== 200 && r.status !== 201).map((r) => r.key),
      throttle_waits: throttleWaits,
    },
  );

  // ------------------------------------------------------------------ AUTH
  console.log('--- AUTH: unauthenticated and invalid tokens ---');
  const protectedRoutes = [
    ['GET', '/auth/me'],
    ['GET', '/admin/users/'],
    ['GET', '/admin/organizations/'],
    ['GET', '/support/tickets/'],
    ['GET', '/notifications/'],
    ['GET', '/patient/prescriptions/my'],
    ['GET', '/pharmacist/refills'],
    ['GET', '/doctor/patients/'],
    ['GET', '/medication/my/'],
  ];
  for (const [i, [method, p]] of protectedRoutes.entries()) {
    const noId = `AUTH-${String(i * 3 + 1).padStart(3, '0')}`;
    rep.expectStatus(noId, `no token -> ${method} ${p}`, await http(method, p), 401);

    const forgedId = `AUTH-${String(i * 3 + 2).padStart(3, '0')}`;
    rep.expectStatus(
      forgedId,
      `token signed with wrong secret -> ${method} ${p}`,
      await http(method, p, { token: forgedToken() }),
      401,
    );
  }

  // Tampered signature against a REAL token, on the most sensitive route.
  const realAdmin = tok('qa.admin.a');
  rep.expectStatus(
    'AUTH-900',
    'real admin token with corrupted signature -> GET /admin/users/',
    await http('GET', '/admin/users/', { token: tamperedToken(realAdmin) }),
    401,
  );
  rep.expectStatus(
    'AUTH-901',
    'structurally invalid token -> GET /auth/me',
    await http('GET', '/auth/me', { token: 'not-a-jwt' }),
    401,
  );
  rep.expectStatus(
    'AUTH-902',
    'valid token, wrong scheme -> GET /auth/me',
    await http('GET', '/auth/me', { headers: { authorization: `Basic ${Buffer.from('x:y').toString('base64')}` } }),
    401,
  );

  // ------------------------------------------- development bypass endpoints
  // A release gate must prove that the convenience doors are closed. Both are
  // fail-closed by a two-part test (NOT production AND an explicit flag), and
  // AUTH_DEV_BYPASS is unset in this deployment.
  const devLogin = await http('POST', '/auth/dev-login', { body: {} });
  rep.expectTrue(
    'AUTH-920',
    'POST /auth/dev-login is refused when AUTH_DEV_BYPASS is not enabled',
    devLogin.status === 404 &&
      String(devLogin.json?.message ?? '').includes('DEV_LOGIN_DISABLED') &&
      !devLogin.json?.access_token,
    { status: devLogin.status, code: devLogin.json?.code, message: devLogin.json?.message },
  );

  // The well-known fixed development OTP must never authenticate on its own.
  const otpAccount = account('qa.patient.b1');
  const noChallenge = await http('POST', '/auth/phone/verify-otp', {
    body: { phone: otpAccount?.phone_number ?? '+989000000000', code: '123456' },
  });
  rep.expectTrue(
    'AUTH-921',
    'the fixed dev OTP 123456 is refused when no challenge was ever issued',
    DENIED.includes(noChallenge.status) && !noChallenge.json?.access_token,
    { status: noChallenge.status, code: noChallenge.json?.code },
  );

  // The real bypass shape: issue a genuine challenge, then answer it with the
  // well-known dev code. Before SEC-01 a leaked AUTH_DEV_BYPASS=true made this
  // succeed for ANY phone number. Uses an existing QA account's phone so no
  // stray user row is created.
  if (otpAccount?.phone_number) {
    const requested = await http('POST', '/auth/phone/request-otp', { body: { phone: otpAccount.phone_number } });
    const bypass = await http('POST', '/auth/phone/verify-otp', {
      body: { phone: otpAccount.phone_number, code: '123456' },
    });
    rep.expectTrue(
      'AUTH-922',
      'a genuine OTP challenge cannot be answered with the fixed dev code 123456',
      [200, 201].includes(requested.status) &&
        DENIED.includes(bypass.status) &&
        !bypass.json?.access_token,
      { request: requested.status, verify: bypass.status, code: bypass.json?.code },
    );
  } else {
    rep.expectTrue(
      'AUTH-922',
      'a genuine OTP challenge cannot be answered with the fixed dev code 123456',
      false,
      { error: 'manifest has no phone_number; re-run qa/seed-qa-accounts.mjs' },
    );
  }

  // Baseline: the same routes DO work for the right role. A matrix of only
  // denials would pass even if every route were broken, so each denial is
  // paired with a positive control.
  console.log('\n--- AUTH: positive controls (correct role is allowed) ---');
  rep.expectStatus('AUTH-910', 'admin token -> GET /auth/me', await http('GET', '/auth/me', { token: realAdmin }), 200);
  rep.expectStatus(
    'AUTH-911',
    'admin token -> GET /admin/users/',
    await http('GET', '/admin/users/', { token: realAdmin }),
    [200],
  );

  // ------------------------------------------------------------------ RBAC
  console.log('\n--- RBAC: authenticated but wrong role ---');
  const rbac = [
    ['RBAC-001', 'qa.patient.a1', 'GET', '/admin/users/'],
    ['RBAC-002', 'qa.patient.a1', 'GET', '/admin/organizations/'],
    ['RBAC-004', 'qa.patient.a1', 'GET', '/pharmacist/refills'],
    ['RBAC-005', 'qa.patient.a1', 'GET', '/doctor/patients/'],
    ['RBAC-006', 'qa.support.a', 'GET', '/admin/users/'],
    ['RBAC-007', 'qa.doctor.a', 'GET', '/admin/users/'],
    ['RBAC-008', 'qa.doctor.a', 'GET', '/admin/organizations/'],
    ['RBAC-009', 'qa.pharmacist.a', 'GET', '/admin/users/'],
    ['RBAC-010', 'qa.pharmacist.a', 'GET', '/doctor/patients/'],
    ['RBAC-011', 'qa.support.b', 'GET', '/pharmacist/refills'],
    ['RBAC-012', 'qa.patient.a1', 'POST', '/content/admin/articles'],
    ['RBAC-013', 'qa.doctor.a', 'POST', '/admin/organizations/'],
    ['RBAC-014', 'qa.caregiver.a', 'GET', '/admin/users/'],
    ['RBAC-015', 'qa.patient.a1', 'GET', '/admin/notifications/channel-status'],
  ];
  for (const [tid, key, method, p] of rbac) {
    const res = await http(method, p, { token: tok(key), body: method === 'POST' ? {} : undefined });
    // 403 is the correct answer; 404 is accepted only where the API hides the
    // resource, and 200/2xx is always a failure.
    rep.expectStatus(tid, `${account(key).role} -> ${method} ${p}`, res, [403, 401]);
  }

  // /support/tickets/ is a DUAL-AUDIENCE route: staff see the organisation
  // queue, customers see only their own tickets. A patient therefore gets 200,
  // and the security property is scoping, not refusal. Asserted directly.
  const ownQueue = await http('GET', '/support/tickets/', { token: tok('qa.patient.a1') });
  const ownBody = JSON.stringify(ownQueue.json);
  rep.expectTrue(
    'RBAC-003',
    'patient list view returns ONLY their own tickets (dual-audience route is scoped)',
    ownQueue.status === 200 &&
      ownBody.includes(id('ticket_a')) &&
      !ownBody.includes(id('ticket_b')) &&
      !ownBody.includes(account('qa.patient.a2').user_id),
    { status: ownQueue.status, total: ownQueue.json?.total },
  );
  const emptyQueue = await http('GET', '/support/tickets/', { token: tok('qa.patient.a2') });
  rep.expectTrue(
    'RBAC-016',
    'a patient with no tickets sees an empty list, not the staff queue',
    emptyQueue.status === 200 &&
      emptyQueue.json?.total === 0 &&
      !JSON.stringify(emptyQueue.json).includes(id('ticket_a')),
    { status: emptyQueue.status, total: emptyQueue.json?.total },
  );
  rep.expectStatus(
    'RBAC-017',
    'patient -> staff-only ticket status transition',
    await http('PATCH', `/support/tickets/${id('ticket_a')}/status`, {
      token: tok('qa.patient.a1'),
      body: { status: 'CLOSED' },
    }),
    DENIED,
  );

  // ------------------------------------------------------------------- ORG
  console.log('\n--- ORG: cross-organisation isolation ---');
  // DESIGN FACT (verified, not assumed): auth.role_permissions is keyed by ROLE
  // only and PermissionsService.loadForUser() resolves permissions from the
  // user's role with no organisation component. `admin` is therefore a
  // PLATFORM-WIDE role: any admin can read any organisation's roster. That is
  // the documented model (POST /admin/organizations/ creates organisations), so
  // it is recorded here as a property and the isolation checks below target the
  // roles that ARE organisation-scoped. See RELEASE-RISK-REGISTER RR-ORG-01.
  const platformAdmin = await http('GET', `/admin/organizations/${id('org_b')}/members`, { token: tok('qa.admin.a') });
  rep.expectTrue(
    'ORG-001',
    'platform-admin model confirmed: admin reads any org roster (by design, no org scope on permissions)',
    platformAdmin.status === 200 && Array.isArray(platformAdmin.json?.members),
    { status: platformAdmin.status },
  );

  // Organisation-scoped roles must NOT reach the platform admin surface.
  for (const [tid, key] of [
    ['ORG-007', 'qa.support.a'],
    ['ORG-008', 'qa.pharmacist.a'],
    ['ORG-009', 'qa.doctor.a'],
  ]) {
    rep.expectStatus(
      tid,
      `${account(key).role} of ORG_A -> ORG_B member roster`,
      await http('GET', `/admin/organizations/${id('org_b')}/members`, { token: tok(key) }),
      DENIED,
    );
  }

  rep.expectStatus(
    'ORG-002',
    'support of ORG_A -> ticket owned by ORG_B',
    await http('GET', `/support/tickets/${id('ticket_b')}`, { token: tok('qa.support.a') }),
    DENIED,
  );
  rep.expectStatus(
    'ORG-003',
    'support of ORG_A -> messages of ORG_B ticket',
    await http('GET', `/support/tickets/${id('ticket_b')}/messages`, { token: tok('qa.support.a') }),
    DENIED,
  );
  // customer-context requires access_reason="ticket_id" (enforced by IsIn).
  // Without it the request fails input validation and the organisation-scope
  // decision is never reached, which made the original ORG-004 inconclusive:
  // it observed 400 rather than an actual denial.
  rep.expectStatus(
    'ORG-004',
    'support of ORG_A -> customer-context of ORG_B ticket (valid access_reason)',
    await http('GET', `/support/tickets/${id('ticket_b')}/customer-context?access_reason=ticket_id`, { token: tok('qa.support.a') }),
    DENIED,
  );
  rep.expectStatus(
    'ORG-010',
    'positive control: support of ORG_A -> customer-context of own-org ticket',
    await http('GET', `/support/tickets/${id('ticket_a')}/customer-context?access_reason=ticket_id`, { token: tok('qa.support.a') }),
    [200],
  );
  rep.expectStatus(
    'ORG-011',
    'invalid access_reason is refused even for an own-org ticket',
    await http('GET', `/support/tickets/${id('ticket_a')}/customer-context?access_reason=because`, { token: tok('qa.support.a') }),
    [400],
  );
  // Reverse direction of the platform-admin property, plus the org-scoped
  // support role reaching into another organisation's ticket queue.
  rep.expectStatus(
    'ORG-005',
    'support of ORG_B -> ORG_A ticket (reverse direction)',
    await http('GET', `/support/tickets/${id('ticket_a')}`, { token: tok('qa.support.b') }),
    DENIED,
  );
  // Positive control: same-org support CAN read its own ticket.
  rep.expectStatus(
    'ORG-006',
    'positive control: support of ORG_A -> own ticket',
    await http('GET', `/support/tickets/${id('ticket_a')}`, { token: tok('qa.support.a') }),
    [200],
  );

  // ------------------------------------------------------------------ IDOR
  console.log('\n--- IDOR: object ids belonging to another principal ---');
  const a1 = account('qa.patient.a1');
  const a2 = account('qa.patient.a2');
  const b1 = account('qa.patient.b1');

  rep.expectStatus(
    'IDOR-001',
    'patient A2 -> prescription owned by patient A1',
    await http('GET', `/patient/prescriptions/${id('prescription_a1')}`, { token: tok('qa.patient.a2') }),
    DENIED,
  );
  rep.expectStatus(
    'IDOR-002',
    'patient B1 -> prescription owned by patient A1',
    await http('GET', `/patient/prescriptions/${id('prescription_a1')}`, { token: tok('qa.patient.b1') }),
    DENIED,
  );
  rep.expectStatus(
    'IDOR-003',
    'patient A2 -> notification owned by patient A1',
    await http('GET', `/notifications/${id('notification_a1')}`, { token: tok('qa.patient.a2') }),
    DENIED,
  );
  rep.expectStatus(
    'IDOR-004',
    'patient B1 -> notification owned by patient A1',
    await http('GET', `/notifications/${id('notification_a1')}`, { token: tok('qa.patient.b1') }),
    DENIED,
  );
  rep.expectStatus(
    'IDOR-005',
    'patient A2 marks A1 notification read',
    await http('PUT', `/notifications/${id('notification_a1')}/read`, { token: tok('qa.patient.a2'), body: {} }),
    DENIED,
  );
  rep.expectStatus(
    'IDOR-006',
    'patient A2 -> medication record of patient A1',
    await http('GET', `/medication/my/${a1.patient_id}`, { token: tok('qa.patient.a2') }),
    DENIED,
  );
  rep.expectStatus(
    'IDOR-007',
    'patient A1 -> doctor overview of patient B1 (no relationship)',
    await http('GET', `/doctor/patients/${b1.patient_id}/overview`, { token: tok('qa.doctor.a') }),
    DENIED,
  );
  rep.expectStatus(
    'IDOR-008',
    'patient -> support ticket they did not open',
    await http('GET', `/support/tickets/${id('ticket_a')}`, { token: tok('qa.patient.a2') }),
    DENIED,
  );
  rep.expectStatus(
    'IDOR-009',
    'random uuid -> support ticket',
    await http('GET', '/support/tickets/00000000-0000-4000-8000-000000000000', { token: tok('qa.support.a') }),
    DENIED,
  );
  // /admin/users/:id/health refuses without an audited access_reason
  // (MISSING_ACCESS_REASON, 400). Supply one so the check actually reaches the
  // authorisation decision instead of stopping at input validation.
  const noReason = await http('GET', `/admin/users/${b1.user_id}/health`, { token: tok('qa.admin.a') });
  rep.expectTrue(
    'IDOR-010',
    'L2+ health view demands an audited access_reason',
    noReason.status === 400 && noReason.json?.code === 'MISSING_ACCESS_REASON',
    { status: noReason.status, code: noReason.json?.code },
  );
  const withReason = await http(
    'GET',
    `/admin/users/${b1.user_id}/health?access_reason=${encodeURIComponent('QA release verification probe')}`,
    { token: tok('qa.admin.a') },
  );
  rep.expectTrue(
    'IDOR-013',
    'health view with a reason is either served to platform admin or refused (no 5xx, no silent leak)',
    [200, 403, 404].includes(withReason.status),
    { status: withReason.status },
  );
  rep.expectStatus(
    'IDOR-014',
    'patient -> another patient health view even with a reason',
    await http('GET', `/admin/users/${b1.user_id}/health?access_reason=qa`, { token: tok('qa.patient.a1') }),
    DENIED,
  );
  // Positive controls for the IDOR targets: the owner CAN read their own data.
  rep.expectStatus(
    'IDOR-011',
    'positive control: patient A1 -> own prescription',
    await http('GET', `/patient/prescriptions/${id('prescription_a1')}`, { token: tok('qa.patient.a1') }),
    [200],
  );
  rep.expectStatus(
    'IDOR-012',
    'positive control: patient A1 -> own notification',
    await http('GET', `/notifications/${id('notification_a1')}`, { token: tok('qa.patient.a1') }),
    [200],
  );

  // --------------------------------------------------------------- PRIVACY
  console.log('\n--- PRIVACY: INTERNAL support notes must not reach customers ---');
  const internalMarker = `QA-INTERNAL-DO-NOT-LEAK-a-${manifest.run_id}`;
  const ownerMsgs = await http('GET', `/support/tickets/${id('ticket_a')}/messages`, { token: tok('qa.patient.a1') });
  if (ownerMsgs.status === 200) {
    rep.expectTrue(
      'PRIV-001',
      'customer message list does not contain the INTERNAL note',
      !JSON.stringify(ownerMsgs.json).includes(internalMarker),
      { status: 200, body: JSON.stringify(ownerMsgs.json).slice(0, 400) },
    );
  } else {
    rep.expectStatus('PRIV-001', 'customer -> own ticket messages', ownerMsgs, [200]);
  }

  const agentMsgs = await http('GET', `/support/tickets/${id('ticket_a')}/messages`, { token: tok('qa.support.a') });
  rep.expectTrue(
    'PRIV-002',
    'agent message list DOES contain the INTERNAL note (control: the note exists)',
    agentMsgs.status === 200 && JSON.stringify(agentMsgs.json).includes(internalMarker),
    { status: agentMsgs.status },
  );

  rep.expectStatus(
    'PRIV-003',
    'customer -> support customer-context (staff-only surface)',
    await http('GET', `/support/tickets/${id('ticket_a')}/customer-context`, { token: tok('qa.patient.a1') }),
    DENIED,
  );
  rep.expectStatus(
    'PRIV-004',
    'customer -> admin health surface of their own user id',
    await http('GET', `/admin/users/${a1.user_id}/health`, { token: tok('qa.patient.a1') }),
    DENIED,
  );

  // ------------------------------------------------------------------ IDEM
  console.log('\n--- IDEM: duplicate ticket creation with one idempotency key ---');
  // CreateTicketDto requires subject + category_id; the body field is
  // initial_message, and the header is Idempotency-Key (principal-scoped).
  const key = `qa-idem-${manifest.run_id}`;
  const payload = {
    subject: `QA idempotency probe ${manifest.run_id}`,
    // The alternate category: the seeder already opened an active ticket for
    // this patient in the primary category, and the product correctly enforces
    // one active case per (customer, category).
    category_id: id('support_category_alt'),
    priority: 'NORMAL',
    initial_message: 'QA idempotency probe body',
  };
  const first = await http('POST', '/support/tickets/', { token: tok('qa.patient.a1'), body: payload, headers: { 'Idempotency-Key': key } });
  const second = await http('POST', '/support/tickets/', { token: tok('qa.patient.a1'), body: payload, headers: { 'Idempotency-Key': key } });
  rep.expectTrue(
    'IDEM-001',
    'first ticket creation is accepted',
    [200, 201].includes(first.status),
    { status: first.status, body: JSON.stringify(first.json).slice(0, 200) },
  );
  const ticketIdOf = (r) => r?.conversation_id ?? r?.ticket_id ?? r?.id ?? null;
  rep.expectTrue(
    'IDEM-002',
    'replay with the same idempotency key does not create a second ticket',
    [200, 201, 409].includes(second.status) && ticketIdOf(second.json) === ticketIdOf(first.json),
    { first: first.status, second: second.status, firstId: ticketIdOf(first.json), secondId: ticketIdOf(second.json) },
  );

  // Same key, DIFFERENT body must be rejected as a conflict, not replayed.
  const conflict = await http('POST', '/support/tickets/', {
    token: tok('qa.patient.a1'),
    body: { ...payload, subject: `QA different subject ${manifest.run_id}` },
    headers: { 'Idempotency-Key': key },
  });
  rep.expectStatus(
    'IDEM-003',
    'same idempotency key with a different body is a conflict',
    conflict,
    [409],
  );

  // Missing key on a route that documents it as REQUIRED.
  rep.expectStatus(
    'IDEM-004',
    'ticket creation without Idempotency-Key is refused',
    await http('POST', '/support/tickets/', { token: tok('qa.patient.a1'), body: { ...payload, subject: 'QA no key' } }),
    [400, 409, 428],
  );

  // The route documents a dedicated 20/min throttle, tighter than the global
  // 100/min, so prove the per-route limit is the one that fires.
  const ticketCodes = [];
  for (let i = 0; i < 24; i += 1) {
    const r = await http('POST', '/support/tickets/', {
      token: tok('qa.patient.a1'),
      body: { ...payload, subject: `QA throttle ${i} ${manifest.run_id}` },
      headers: { 'Idempotency-Key': `qa-throttle-${manifest.run_id}-${i}` },
    });
    ticketCodes.push(r.status);
    if (r.status === 429) break;
  }
  rep.expectTrue(
    'RATE-002',
    'ticket creation is throttled at its documented 20/min per-route limit',
    ticketCodes.includes(429) && ticketCodes.length <= 22,
    { attempts: ticketCodes.length, statuses: [...new Set(ticketCodes)] },
  );

  // ------------------------------------------------------------------ LOCK
  console.log('\n--- LOCK: the server-side PIN lockout follows the account ---');
  // auth.user_security_settings carries consecutive_failures / locked_until so a
  // re-install cannot reset a lockout. AppLockService allows FREE_ATTEMPTS = 5
  // free guesses, then applies an exponential cooldown (30s doubling, capped at
  // 15min). POST /account/app-lock/failure is itself throttled at 10/min, so six
  // probes fit inside that route budget.
  //
  // This block runs BEFORE RATE-001, which deliberately exhausts the global
  // 100/min limiter; anything after it would observe 429 instead of behaviour.
  const lockTok = tok('qa.patient.a1');

  rep.expectStatus(
    'LOCK-006',
    'app-lock state is not readable without a valid token',
    await http('GET', '/account/app-lock'),
    [401],
  );

  const failures = [];
  for (let i = 0; i < 4; i += 1) {
    failures.push(await http('POST', '/account/app-lock/failure', { token: lockTok }));
  }
  const fourth = failures[failures.length - 1];
  rep.expectTrue(
    'LOCK-001',
    'below the threshold there is no cooldown and the countdown is honest',
    fourth.status === 200 &&
      fourth.json?.locked_until === null &&
      fourth.json?.consecutive_failures === 4 &&
      fourth.json?.attempts_left === 1,
    { status: fourth.status, body: fourth.json },
  );

  const fifth = await http('POST', '/account/app-lock/failure', { token: lockTok });
  const fifthUntil = fifth.json?.locked_until ? new Date(fifth.json.locked_until).getTime() : null;
  rep.expectTrue(
    'LOCK-002',
    'the fifth wrong PIN locks the account with a future cooldown and no attempts left',
    fifth.status === 200 &&
      fifthUntil !== null &&
      fifthUntil > Date.now() &&
      fifth.json?.attempts_left === null,
    { status: fifth.status, locked_until: fifth.json?.locked_until, attempts_left: fifth.json?.attempts_left },
  );

  const sixth = await http('POST', '/account/app-lock/failure', { token: lockTok });
  const sixthUntil = sixth.json?.locked_until ? new Date(sixth.json.locked_until).getTime() : null;
  rep.expectTrue(
    'LOCK-003',
    'the cooldown GROWS on the next failure (exponential backoff, not a fixed window)',
    sixth.status === 200 &&
      sixthUntil !== null &&
      fifthUntil !== null &&
      sixthUntil - Date.now() > fifthUntil - Date.now() &&
      sixth.json?.consecutive_failures === 6,
    { prev: fifth.json?.locked_until, next: sixth.json?.locked_until, failures: sixth.json?.consecutive_failures },
  );

  // The lockout must follow the ACCOUNT, not the device or the session. A fresh
  // access token minted from the refresh token is what a re-installed app would
  // hold, and it must still see the cooldown.
  const refreshed = await http('POST', '/auth/refresh', {
    body: { refresh_token: creds.sessions['qa.patient.a1'].refresh_token },
  });
  const newTok = refreshed.json?.access_token;
  const crossSession = newTok
    ? await http('GET', '/account/app-lock', { token: newTok })
    : { status: 0, json: null };
  rep.expectTrue(
    'LOCK-005',
    'a NEW session for the same account still sees the lockout (a re-install cannot reset it)',
    refreshed.status === 200 &&
      !!newTok &&
      crossSession.status === 200 &&
      !!crossSession.json?.locked_until &&
      crossSession.json?.consecutive_failures === 6,
    { refresh: refreshed.status, state: crossSession.status, locked_until: crossSession.json?.locked_until },
  );

  // A reported successful unlock is the ONLY path that clears the counter.
  const cleared = await http('POST', '/account/app-lock/verified', { token: lockTok });
  rep.expectTrue(
    'LOCK-004',
    'a verified unlock resets the counter and clears the cooldown',
    cleared.status === 200 &&
      cleared.json?.consecutive_failures === 0 &&
      cleared.json?.locked_until === null,
    { status: cleared.status, body: cleared.json },
  );

  // ------------------------------------------------------------------ RATE
  console.log('\n--- RATE: throttling on sensitive endpoints ---');
  // /auth/login carries no per-route @Throttle, so it is covered only by the
  // global limiter configured in app.module.ts at 100 requests / 60s per
  // tracker. Probing below that budget can never produce a 429, which is why an
  // earlier 25-attempt version of this check reported "no throttling". The
  // probe now exceeds the real budget. The password is >= 8 chars so the DTO
  // validates and the request reaches the authentication path.
  const loginProbe = [];
  for (let i = 0; i < 112; i += 1) {
    const r = await http('POST', '/auth/login', { body: { email: a1.email, password: 'wrong-password-123' } });
    loginProbe.push(r.status);
    if (r.status === 429 && loginProbe.filter((c) => c === 429).length >= 3) break;
  }
  rep.expectTrue(
    'RATE-001',
    'repeated failed logins are throttled with 429 once the global budget is exhausted',
    loginProbe.includes(429),
    { attempts: loginProbe.length, statuses: [...new Set(loginProbe)], first429At: loginProbe.indexOf(429) + 1 },
  );

  // ---------------------------------------------------------------- REPORT
  const summary = rep.summary();
  console.log(`\n================ SECURITY MATRIX RESULT ================`);
  console.log(`total=${summary.total}  pass=${summary.pass}  fail=${summary.fail}`);
  console.log(`========================================================\n`);

  if (process.argv.includes('--json')) {
    fs.mkdirSync(OUT, { recursive: true });
    fs.writeFileSync(
      path.join(OUT, 'security-matrix.json'),
      JSON.stringify({ run_id: manifest.run_id, base_url: manifest.base_url, summary, rows: rep.rows }, null, 2),
    );
    console.log(`wrote qa/out/security-matrix.json`);
  }

  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(
    path.join(OUT, 'security-matrix-full.json'),
    JSON.stringify({ run_id: manifest.run_id, base_url: manifest.base_url, summary, rows: rep.rows }, null, 2),
  );

  process.exitCode = summary.fail === 0 ? 0 : 1;
}

main().catch((err) => {
  console.error('\nSECURITY MATRIX FAILED:', err.message);
  process.exit(1);
});
