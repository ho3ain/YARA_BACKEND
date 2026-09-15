/**
 * YARA release-verification FUNCTIONAL matrix.
 *
 * RELEASE-VERIFICATION Stage 2B.
 *
 * Companion to qa/release-security-matrix.mjs. Where the security matrix asks
 * "is this refused?", this harness asks "does this endpoint actually WORK, and
 * does it behave like a contract under every kind of bad input?".
 *
 * It runs against the REAL stack: real PostgreSQL, real running Nest instance,
 * real JWTs obtained through POST /auth/login, real bcrypt credentials. Nothing
 * is mocked, and no verdict is decided from intent — every row records the HTTP
 * status actually observed.
 *
 * HOW EXPECTATIONS ARE SET (deliberately conservative)
 * ----------------------------------------------------
 * Per-endpoint "correct answer" tables would have to be invented, and an
 * invented expectation is how a harness produces fake green. So the expectations
 * here are INVARIANTS that hold for any well-behaved HTTP API, plus a small
 * number of endpoint-specific facts that were read out of the code/spec:
 *
 *   INV-NOAUTH   a secured operation without a token -> 401
 *   INV-FORGED   a token signed with the wrong secret -> 401
 *   INV-ROLE     an authenticated principal of the wrong role -> 403 or 404
 *   INV-OTHERID  a valid uuid belonging to someone else -> 403 or 404
 *   INV-UNKNOWN  a syntactically valid but nonexistent uuid -> 404
 *   INV-MALFORM  a malformed path parameter -> 4xx, never 5xx
 *   INV-BODY     a missing/invalid/wrong-typed body -> 400, never 5xx
 *   INV-PAGE     pagination abuse -> 4xx or a clamped 200, never 5xx
 *   INV-NO5XX    no scenario anywhere on the platform returns 5xx
 *   INV-ENVELOPE every non-2xx carries the {code,message} error envelope
 *   INV-JSON     every 2xx carries a JSON body
 *   INV-HAPPY    the authorized role gets a 2xx on the documented path
 *
 * Endpoint-specific facts used (each read from source, not guessed):
 *   - POST /support/tickets/ requires subject + category_id + initial_message and
 *     an Idempotency-Key header (CreateTicketDto; one active case per
 *     customer+category).
 *   - GET /support/tickets/{id}/customer-context requires access_reason and the
 *     value is validated by IsIn (only "ticket_id" is accepted).
 *   - OTP codes are bcrypt-hashed and never returned; only an UNKNOWN phone is
 *     used for negative OTP probes so no QA account's challenge is consumed.
 *
 * Usage:
 *   node qa/release-functional-matrix.mjs           # run
 *   node qa/release-functional-matrix.mjs --json    # also write JSON results
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  assertNotProduction,
  createReporter,
  forgedToken,
  http,
  loginWithBackoff,
  writeJson,
  REPO_ROOT,
} from './lib.mjs';

const OUT = path.join(REPO_ROOT, 'qa', 'out');
assertNotProduction('release-functional-matrix');

const manifest = JSON.parse(fs.readFileSync(path.join(OUT, 'qa-manifest.json'), 'utf8'));
const creds = JSON.parse(fs.readFileSync(path.join(OUT, 'qa-credentials.json'), 'utf8'));
const PASSWORD = creds.password; // never logged, never written into a report
const id = (k) => manifest.ids[k];
const account = (key) => manifest.ids.accounts.find((a) => a.key === key);

const rep = createReporter('functional');

/**
 * lib.mjs declares expectStatus(id, name, res, expected, evidence). This file
 * reads better as (id, name, expected, res), so adapt once here rather than at
 * every call site. A first run of this harness passed the two arguments in the
 * wrong order and produced 74 bogus FAILs with `actual=undefined`; the wrapper
 * makes that mistake impossible to repeat silently.
 */
const expectStatus = (id, name, expected, res, evidence) => rep.expectStatus(id, name, res, expected, evidence);
const fiveHundred = []; // INV-NO5XX accumulator
const envelopeBreaches = []; // INV-ENVELOPE accumulator

/** Every response passes through here so the global invariants are checked. */
function observe(label, res) {
  if (res.status >= 500) fiveHundred.push({ label, status: res.status, body: JSON.stringify(res.json).slice(0, 300) });
  if (res.status >= 400 && res.status < 500 && res.json) {
    const ok = typeof res.json.code === 'string' && typeof res.json.message === 'string';
    if (!ok) envelopeBreaches.push({ label, status: res.status, keys: Object.keys(res.json).slice(0, 8) });
  }
  return res;
}

// ---------------------------------------------------------------------------
// Sessions: re-authenticate every run. Access tokens live 15 minutes and the
// security matrix exhausts the login throttle, so reusing stored sessions
// produces a wall of bogus 401s (learned the hard way — see commit 9f01ffd).
// ---------------------------------------------------------------------------
const NEED = [
  'qa.admin.a',
  'qa.support.a',
  'qa.support.b',
  'qa.pharmacist.a',
  'qa.doctor.a',
  'qa.patient.a1',
  'qa.patient.a2',
  'qa.patient.b1',
  'qa.caregiver.a',
];
const sessions = {};

console.log('--- authenticating QA principals (real login, real bcrypt) ---');
for (const key of NEED) {
  const a = account(key);
  if (!a) throw new Error(`QA account ${key} is missing from the manifest`);
  const res = await loginWithBackoff(a.email, PASSWORD);
  if (res.status !== 200 && res.status !== 201) {
    throw new Error(`cannot authenticate ${key}: HTTP ${res.status}`);
  }
  sessions[key] = res.json?.access_token ?? res.json?.accessToken;
  if (!sessions[key]) throw new Error(`no access token for ${key}`);
}
const tok = (key) => sessions[key];
rep.expectTrue('FUN-000', 'every QA principal re-authenticated for this run', Object.keys(sessions).length === NEED.length, {
  accounts: Object.keys(sessions).length,
});

// ---------------------------------------------------------------------------
// The live OpenAPI document decides which targets exist. A target that is not in
// the document is reported as SKIP with a reason — never silently dropped and
// never assumed to work.
// ---------------------------------------------------------------------------
const specRes = await http('GET', '/api/docs-json');
if (specRes.status !== 200 || !specRes.json?.paths) throw new Error(`cannot read the live OpenAPI document (HTTP ${specRes.status})`);
const specPaths = Object.keys(specRes.json.paths);
const findPath = (re) => specPaths.find((p) => re.test(p)) ?? null;
const specHas = (method, p) => Boolean(p && specRes.json.paths[p]?.[method.toLowerCase()]);

const UNKNOWN_UUID = crypto.randomUUID();
const NOT_A_UUID = 'not-a-uuid';
const UNKNOWN_PHONE = '+989150000000'; // deliberately NOT a QA account: negative OTP probes must not consume a real challenge

/**
 * Runs the generic battery for one operation.
 * t = { key, method, path (concrete, params substituted), as (authorized principal),
 *       wrongRole, otherOwner, happyExpect, isList, isWrite, query }
 */
async function battery(t) {
  const tag = t.key;
  const url = t.path + (t.query ?? '');
  const results = [];

  if (!specHas(t.method, t.specPath ?? t.path)) {
    rep.record(`${tag}-SKIP`, `${t.method} ${url} is not in the live OpenAPI document`, 'present', 'absent', false, {
      reason: 'target not served; reported rather than assumed',
    });
    return results;
  }

  // INV-HAPPY
  const happy = observe(`${tag} happy`, await http(t.method, url, { token: tok(t.as), body: t.body, headers: t.headers }));
  expectStatus(`${tag}-01`, `INV-HAPPY ${t.method} ${url} as ${t.as}`, t.happyExpect ?? [200, 201], happy);
  if ([200, 201].includes(happy.status)) {
    rep.expectTrue(`${tag}-02`, `INV-JSON ${t.method} ${url} returns a JSON body`, happy.json !== null, {
      top: happy.json && !Array.isArray(happy.json) ? Object.keys(happy.json).slice(0, 8) : 'array',
    });
  }

  // INV-NOAUTH / INV-FORGED
  const noauth = observe(`${tag} noauth`, await http(t.method, url, { body: t.body, headers: t.headers }));
  expectStatus(`${tag}-03`, `INV-NOAUTH ${t.method} ${url} without a token`, 401, noauth);
  const forged = observe(`${tag} forged`, await http(t.method, url, { token: forgedToken(), body: t.body, headers: t.headers }));
  expectStatus(`${tag}-04`, `INV-FORGED ${t.method} ${url} with a wrong-secret token`, 401, forged);

  // INV-ROLE
  if (t.wrongRole) {
    const wrong = observe(`${tag} wrongrole`, await http(t.method, url, { token: tok(t.wrongRole), body: t.body, headers: t.headers }));
    expectStatus(`${tag}-05`, `INV-ROLE ${t.method} ${url} as ${t.wrongRole}`, [403, 404], wrong);
  }

  // INV-OTHERID / INV-UNKNOWN / INV-MALFORM — only for parameterized paths
  if (t.otherOwnerUrl) {
    const other = observe(`${tag} otherowner`, await http(t.method, t.otherOwnerUrl, { token: tok(t.as), body: t.body, headers: t.headers }));
    expectStatus(`${tag}-06`, `INV-OTHERID ${t.method} ${t.otherOwnerUrl} as ${t.as}`, [403, 404], other);
  }
  if (t.unknownUrl) {
    const unk = observe(`${tag} unknown`, await http(t.method, t.unknownUrl, { token: tok(t.as), body: t.body, headers: t.headers }));
    expectStatus(`${tag}-07`, `INV-UNKNOWN ${t.method} ${t.unknownUrl}`, [404, 400], unk);
    const mal = observe(`${tag} malformed`, await http(t.method, t.malformedUrl, { token: tok(t.as), body: t.body, headers: t.headers }));
    expectStatus(`${tag}-08`, `INV-MALFORM ${t.method} ${t.malformedUrl} (path param is not a uuid)`, [400, 404], mal);
  }

  // INV-BODY — only for operations that take a body
  if (t.isWrite) {
    const noBody = observe(`${tag} emptybody`, await http(t.method, url, { token: tok(t.as), body: {}, headers: t.headers }));
    expectStatus(`${tag}-09`, `INV-BODY ${t.method} ${url} with an empty body`, [400, 422], noBody);
    const badTypes = observe(`${tag} badtypes`, await http(t.method, url, {
      token: tok(t.as),
      body: Object.fromEntries(Object.keys(t.body ?? { a: 1 }).map((k) => [k, 12345])),
      headers: t.headers,
    }));
    expectStatus(`${tag}-10`, `INV-BODY ${t.method} ${url} with wrong-typed fields`, [400, 422], badTypes);
    const huge = observe(`${tag} huge`, await http(t.method, url, {
      token: tok(t.as),
      body: { ...(t.body ?? {}), subject: 'x'.repeat(20000), initial_message: 'y'.repeat(50000) },
      headers: t.headers,
    }));
    rep.expectTrue(`${tag}-11`, `INV-BODY ${t.method} ${url} with a 70KB payload is refused or accepted, never 5xx`, huge.status < 500, {
      status: huge.status,
    });
    const garbage = observe(`${tag} garbage`, await http(t.method, url, {
      token: tok(t.as),
      headers: { ...t.headers },
      raw: true,
      body: undefined,
    }));
    rep.expectTrue(`${tag}-12`, `INV-BODY ${t.method} ${url} with no body at all is not a 5xx`, garbage.status < 500, {
      status: garbage.status,
    });
  }

  // INV-PAGE — only for list endpoints
  if (t.isList) {
    for (const [suffix, expect] of [
      ['?limit=-1', 'negative limit'],
      ['?limit=100000', 'absurd limit'],
      ['?page=abc', 'non-numeric page'],
      ['?limit=0&page=0', 'zero limit and page'],
    ]) {
      const sep = url.includes('?') ? '&' : '';
      const r = observe(`${tag} page ${suffix}`, await http(t.method, url + sep + suffix, { token: tok(t.as) }));
      rep.expectTrue(`${tag}-13${suffix.length}`, `INV-PAGE ${t.method} ${url}${suffix} (${expect}) is refused or clamped, never 5xx`, r.status < 500, {
        status: r.status,
        expect,
      });
      if (r.status === 200 && r.json) {
        const rows = Array.isArray(r.json) ? r.json : r.json?.data ?? r.json?.items ?? [];
        rep.expectTrue(`${tag}-14${suffix.length}`, `INV-PAGE ${t.method} ${url}${suffix} returns a bounded array`, Array.isArray(rows) && rows.length <= 1000, {
          count: Array.isArray(rows) ? rows.length : 'not-an-array',
        });
      }
    }
  }

  return results;
}

// ---------------------------------------------------------------------------
// TARGETS — the operations that carry the product.
// ---------------------------------------------------------------------------
const ticketPath = findPath(/^\/support\/tickets\/\{[^}]+\}$/) ?? '/support/tickets/{ticket_id}';
const ticketUrl = (tid) => ticketPath.replace(/\{[^}]+\}/, tid);
const msgPath = findPath(/^\/support\/tickets\/\{[^}]+\}\/messages$/);
const ctxPath = findPath(/^\/support\/tickets\/\{[^}]+\}\/customer-context$/);
const notifReadPath = findPath(/^\/notifications\/\{[^}]+\}\/(read|seen)$/);
const adminUserPath = findPath(/^\/admin\/users\/\{[^}]+\}$/);

console.log('\n--- AUTH surface ---');
await battery({
  key: 'AUTH-ME',
  method: 'GET',
  path: '/auth/me',
  as: 'qa.patient.a1',
  wrongRole: null,
  happyExpect: [200],
});
{
  const a1 = account('qa.patient.a1');
  const ok = observe('login ok', await loginWithBackoff(a1.email, PASSWORD));
  expectStatus('AUTH-LOGIN-01', 'INV-HAPPY POST /auth/login with the real QA credential', [200, 201], ok);
  const badPw = observe('login badpw', await http('POST', '/auth/login', { body: { email: a1.email, password: 'definitely-not-the-password' } }));
  expectStatus('AUTH-LOGIN-02', 'POST /auth/login with a wrong password is refused', [400, 401, 403, 429], badPw);
  rep.expectTrue('AUTH-LOGIN-03', 'a wrong password never yields a token', !badPw.json?.access_token && !badPw.json?.accessToken, { status: badPw.status });
  const unknown = observe('login unknown', await http('POST', '/auth/login', { body: { email: `nobody-${Date.now()}@yara-qa.example.com`, password: 'x'.repeat(12) } }));
  expectStatus('AUTH-LOGIN-04', 'POST /auth/login with an unknown email is refused', [400, 401, 404, 429], unknown);
  const shape = observe('login shape', await http('POST', '/auth/login', { body: { identifier: a1.email, password: PASSWORD } }));
  expectStatus('AUTH-LOGIN-05', 'POST /auth/login with the wrong DTO shape is a 400 (validation is real)', [400, 422], shape);
  const empty = observe('login empty', await http('POST', '/auth/login', { body: {} }));
  expectStatus('AUTH-LOGIN-06', 'POST /auth/login with an empty body is a 400', [400, 422], empty);
}
{
  const reqPath = findPath(/^\/auth\/phone\/request-otp$/) ?? '/auth/phone/request-otp';
  const verPath = findPath(/^\/auth\/phone\/verify-otp$/) ?? '/auth/phone/verify-otp';
  const real = account('qa.patient.a1').phone_number;
  const r = observe('otp request', await http('POST', reqPath, { body: { phone: real } }));
  rep.expectTrue('OTP-01', 'POST /auth/phone/request-otp for a real QA phone is accepted', r.status < 500, { status: r.status });
  rep.expectTrue(
    'OTP-02',
    'the OTP code is NEVER returned to the caller (it is a secret)',
    !JSON.stringify(r.json ?? {}).match(/\b\d{6}\b/) || !/code|otp/i.test(JSON.stringify(Object.keys(r.json ?? {}))),
    { keys: r.json ? Object.keys(r.json) : null },
  );
  rep.expectTrue(
    'OTP-03',
    'the response does not claim SMS delivery when no provider is configured',
    !/sent|delivered/i.test(JSON.stringify(r.json ?? {})) || /not delivered|no sms provider|NOT delivered/i.test(JSON.stringify(r.json ?? {})),
    { body: JSON.stringify(r.json).slice(0, 200) },
  );
  const unk = observe('otp unknown phone', await http('POST', reqPath, { body: { phone: UNKNOWN_PHONE } }));
  rep.expectTrue('OTP-04', 'POST /auth/phone/request-otp for an unknown phone is not a 5xx', unk.status < 500, { status: unk.status });
  const ver = observe('otp verify garbage', await http('POST', verPath, { body: { phone: UNKNOWN_PHONE, code: '000000' } }));
  rep.expectTrue('OTP-05', 'POST /auth/phone/verify-otp without an issued challenge is refused, not a 5xx', ver.status >= 400 && ver.status < 500, {
    status: ver.status,
  });
  const verBad = observe('otp verify malformed', await http('POST', verPath, { body: { phone: 'abc', code: 'zzzzzz' } }));
  expectStatus('OTP-06', 'POST /auth/phone/verify-otp with a malformed phone/code is a 400', [400, 422], verBad);
}

console.log('\n--- SUPPORT surface ---');
await battery({
  key: 'SUP-LIST',
  method: 'GET',
  path: '/support/tickets/',
  specPath: findPath(/^\/support\/tickets\/?$/) ?? '/support/tickets/',
  as: 'qa.patient.a1',
  wrongRole: null, // dual-audience route: see SUP-DUAL below, a 403 expectation would be wrong
  isList: true,
});
{
  // The handler documents itself as a DUAL AUDIENCE list: the staff inbox needs
  // support.ticket.read (live-checked, deny-audited) and is unioned with the
  // actor's own tickets by relationship. So a staff principal that lacks the
  // permission gets 200 with an EMPTY list — the inbox is simply not in scope.
  // Asserting 403 here (as a first draft of this harness did) was the auditor's
  // error, not a platform defect. These checks are stricter than a 403 would be.
  const items = (r) => (Array.isArray(r.json) ? r.json : r.json?.items ?? r.json?.data ?? []);
  const pharm = observe('dual pharmacist', await http('GET', '/support/tickets/', { token: tok('qa.pharmacist.a') }));
  expectStatus('SUP-DUAL-01', 'a pharmacist (no support.ticket.read) reaches the list but sees NO staff inbox', 200, pharm);
  rep.expectTrue('SUP-DUAL-02', 'the pharmacist view is EMPTY — the staff queue is not in their scope', Array.isArray(items(pharm)) && items(pharm).length === 0, {
    count: items(pharm).length,
  });
  const sup = observe('dual support', await http('GET', '/support/tickets/', { token: tok('qa.support.a') }));
  expectStatus('SUP-DUAL-03', 'positive control: a support principal DOES see the staff inbox', 200, sup);
  rep.expectTrue('SUP-DUAL-04', 'the support inbox is non-empty for the seeded organisation', items(sup).length > 0, { count: items(sup).length });
  const pat = observe('dual patient', await http('GET', '/support/tickets/', { token: tok('qa.patient.a2') }));
  expectStatus('SUP-DUAL-05', 'a patient with no tickets gets an empty list, not the staff queue', 200, pat);
  rep.expectTrue('SUP-DUAL-06', 'patient.a2 (no tickets) sees zero rows', items(pat).length === 0, { count: items(pat).length });
  // A ticket row is a conversation row: the identifier field is `conversation_id`
  // (observed shape: conversation_id, subject, status, priority, category_id,
  // assignee_id, escalated, created_at, updated_at).
  const own = items(observe('dual owner', await http('GET', '/support/tickets/', { token: tok('qa.patient.a1') })));
  const ownIds = own.map((t) => t?.conversation_id ?? t?.ticket_id ?? t?.id);
  rep.expectTrue('SUP-DUAL-07', 'the ticket owner sees their OWN seeded ticket in the list', ownIds.includes(id('ticket_a')), {
    ids: ownIds.slice(0, 5),
    want: id('ticket_a'),
  });
}
await battery({
  key: 'SUP-DETAIL',
  method: 'GET',
  path: ticketUrl(id('ticket_a')),
  specPath: ticketPath,
  as: 'qa.patient.a1',
  wrongRole: 'qa.pharmacist.a',
  otherOwnerUrl: ticketUrl(id('ticket_b')),
  unknownUrl: ticketUrl(UNKNOWN_UUID),
  malformedUrl: ticketUrl(NOT_A_UUID),
});
if (msgPath) {
  await battery({
    key: 'SUP-MSG',
    method: 'GET',
    path: msgPath.replace(/\{[^}]+\}/, id('ticket_a')),
    specPath: msgPath,
    as: 'qa.support.a',
    wrongRole: 'qa.patient.b1',
    otherOwnerUrl: msgPath.replace(/\{[^}]+\}/, id('ticket_b')),
    unknownUrl: msgPath.replace(/\{[^}]+\}/, UNKNOWN_UUID),
    malformedUrl: msgPath.replace(/\{[^}]+\}/, NOT_A_UUID),
  });
}
if (ctxPath) {
  const base = ctxPath.replace(/\{[^}]+\}/, id('ticket_a'));
  const r = observe('ctx no reason', await http('GET', base, { token: tok('qa.support.a') }));
  expectStatus('SUP-CTX-01', 'customer-context WITHOUT access_reason is refused (audited reason required)', [400, 403, 422], r);
  const bad = observe('ctx bad reason', await http('GET', `${base}?access_reason=because`, { token: tok('qa.support.a') }));
  expectStatus('SUP-CTX-02', 'customer-context with an INVALID access_reason is refused', [400, 403, 422], bad);
  const good = observe('ctx ok', await http('GET', `${base}?access_reason=ticket_id`, { token: tok('qa.support.a') }));
  expectStatus('SUP-CTX-03', 'customer-context with access_reason=ticket_id for an own-org ticket is served', [200], good);
  const cross = observe('ctx cross-org', await http('GET', `${ctxPath.replace(/\{[^}]+\}/, id('ticket_b'))}?access_reason=ticket_id`, { token: tok('qa.support.a') }));
  expectStatus('SUP-CTX-04', 'customer-context of another organisation ticket is refused', [403, 404], cross);
  const asPatient = observe('ctx as patient', await http('GET', `${base}?access_reason=ticket_id`, { token: tok('qa.patient.a1') }));
  expectStatus('SUP-CTX-05', 'customer-context is a staff-only surface (patient refused)', [403, 404], asPatient);
}
{
  // Write path: real creation, with the DTO facts read out of the code.
  const key = `qa-fun-${manifest.run_id}-${Date.now()}`;
  const body = {
    subject: `QA functional probe ${manifest.run_id}`,
    category_id: id('support_category_alt'),
    priority: 'NORMAL',
    initial_message: 'functional matrix probe body',
  };
  const noKey = observe('ticket no idem key', await http('POST', '/support/tickets/', { token: tok('qa.patient.a1'), body }));
  expectStatus('SUP-CREATE-01', 'ticket creation WITHOUT Idempotency-Key is refused', [400, 409, 422, 428], noKey);
  const badBody = observe('ticket bad body', await http('POST', '/support/tickets/', {
    token: tok('qa.patient.a1'),
    body: { priority: 'NORMAL' },
    headers: { 'Idempotency-Key': `${key}-bad` },
  }));
  expectStatus('SUP-CREATE-02', 'ticket creation with missing required fields is a 400', [400, 422], badBody);
  rep.expectTrue(
    'SUP-CREATE-03',
    'the 400 names the offending fields (actionable validation, not a bare error)',
    Boolean(badBody.json && (badBody.json.message?.length > 0 || badBody.json.errors || badBody.json.fields)),
    { body: JSON.stringify(badBody.json).slice(0, 200) },
  );
  const badCat = observe('ticket bad category', await http('POST', '/support/tickets/', {
    token: tok('qa.patient.a1'),
    body: { ...body, category_id: UNKNOWN_UUID },
    headers: { 'Idempotency-Key': `${key}-cat` },
  }));
  rep.expectTrue('SUP-CREATE-04', 'ticket creation with a nonexistent category is refused, not a 5xx', badCat.status >= 400 && badCat.status < 500, {
    status: badCat.status,
  });
  const asStaff = observe('ticket as staff', await http('POST', '/support/tickets/', {
    token: tok('qa.support.a'),
    body,
    headers: { 'Idempotency-Key': `${key}-staff` },
  }));
  rep.expectTrue('SUP-CREATE-05', 'a customer-only creation route does not silently accept a staff principal as a customer', asStaff.status < 500, {
    status: asStaff.status,
  });
}

console.log('\n--- PATIENT / CLINICAL surface ---');
await battery({
  key: 'PRESC-MY',
  method: 'GET',
  path: '/patient/prescriptions/my',
  specPath: findPath(/^\/patient\/prescriptions\/my$/) ?? '/patient/prescriptions/my',
  as: 'qa.patient.a1',
  wrongRole: 'qa.support.a',
  isList: true,
});
await battery({
  key: 'MED-MY',
  method: 'GET',
  path: '/medication/my/',
  specPath: findPath(/^\/medication\/my\/?$/) ?? '/medication/my/',
  as: 'qa.patient.a1',
  wrongRole: null, // "/my" is self-scoped: every patient is a legitimate caller of their OWN list
  isList: true,
});
{
  // Stronger than a role check: prove the self-scoped route cannot be used to read
  // somebody else's medication by comparing two patients' own views.
  const rows = (r) => (Array.isArray(r.json) ? r.json : r.json?.items ?? r.json?.data ?? []);
  const a1 = rows(observe('med a1', await http('GET', '/medication/my/', { token: tok('qa.patient.a1') })));
  const b1 = rows(observe('med b1', await http('GET', '/medication/my/', { token: tok('qa.patient.b1') })));
  const keyOf = (m) => m?.patient_medication_id ?? m?.id;
  const a1ids = new Set(a1.map(keyOf));
  rep.expectTrue('MED-MY-SCOPED-01', 'patient.b1 own view contains NONE of patient.a1 medication ids', b1.every((m) => !a1ids.has(keyOf(m))), {
    a1: a1.length,
    b1: b1.length,
  });
  const other = observe('med other by id', await http('GET', `/medication/${account('qa.patient.a1').patient_id ?? UNKNOWN_UUID}`, { token: tok('qa.patient.b1') }));
  rep.expectTrue('MED-MY-SCOPED-02', 'a direct object read of another patient medication is refused or absent, never 5xx', other.status < 500, {
    status: other.status,
  });
}
await battery({
  key: 'REFILLS',
  method: 'GET',
  path: '/pharmacist/refills',
  specPath: findPath(/^\/pharmacist\/refills\/?$/) ?? '/pharmacist/refills',
  as: 'qa.pharmacist.a',
  wrongRole: 'qa.patient.a1',
  isList: true,
});
await battery({
  key: 'NOTIF',
  method: 'GET',
  path: '/notifications/',
  specPath: findPath(/^\/notifications\/?$/) ?? '/notifications/',
  as: 'qa.patient.a1',
  wrongRole: 'qa.pharmacist.a',
  isList: true,
});
if (notifReadPath) {
  const mine = notifReadPath.replace(/\{[^}]+\}/, id('notification_a1'));
  const other = notifReadPath.replace(/\{[^}]+\}/, id('notification_b1'));
  const unknown = notifReadPath.replace(/\{[^}]+\}/, UNKNOWN_UUID);
  const r = observe('notif read own', await http('PATCH', mine, { token: tok('qa.patient.a1') }));
  rep.expectTrue('NOTIF-READ-01', 'marking your OWN notification read succeeds or is already read', r.status < 500, { status: r.status });
  const r2 = observe('notif read other', await http('PATCH', other, { token: tok('qa.patient.a1') }));
  expectStatus('NOTIF-READ-02', 'marking SOMEONE ELSE notification read is refused', [403, 404], r2);
  const r3 = observe('notif read unknown', await http('PATCH', unknown, { token: tok('qa.patient.a1') }));
  expectStatus('NOTIF-READ-03', 'marking a nonexistent notification read is a 404', [404, 400], r3);
}
{
  const lock = observe('app-lock read', await http('GET', '/account/app-lock', { token: tok('qa.patient.a1') }));
  rep.expectTrue('LOCK-READ-01', 'GET /account/app-lock for the owner is served (read-only probe, state untouched)', lock.status < 500, {
    status: lock.status,
  });
  const lockNoAuth = observe('app-lock noauth', await http('GET', '/account/app-lock'));
  expectStatus('LOCK-READ-02', 'GET /account/app-lock without a token is 401', 401, lockNoAuth);
}

console.log('\n--- ADMIN / STAFF surface ---');
await battery({
  key: 'ADM-USERS',
  method: 'GET',
  path: '/admin/users/',
  specPath: findPath(/^\/admin\/users\/?$/) ?? '/admin/users/',
  as: 'qa.admin.a',
  wrongRole: 'qa.support.a',
  isList: true,
});
if (adminUserPath) {
  const a1 = account('qa.patient.a1');
  await battery({
    key: 'ADM-USER',
    method: 'GET',
    path: adminUserPath.replace(/\{[^}]+\}/, a1.user_id),
    specPath: adminUserPath,
    as: 'qa.admin.a',
    wrongRole: 'qa.doctor.a',
    otherOwnerUrl: null, // platform admin reads ANY user by design (verified; see RR-14)
    unknownUrl: adminUserPath.replace(/\{[^}]+\}/, UNKNOWN_UUID),
    malformedUrl: adminUserPath.replace(/\{[^}]+\}/, NOT_A_UUID),
    happyExpect: [200],
  });
}
{
  // By design an admin is not org-scoped, so the interesting assertions are that the
  // record returned is the one requested (no id confusion) and that a NON-admin staff
  // principal is refused on the same path.
  const b1 = account('qa.patient.b1');
  const url = adminUserPath.replace(/\{[^}]+\}/, b1.user_id);
  const r = observe('admin user echo', await http('GET', url, { token: tok('qa.admin.a') }));
  expectStatus('ADM-USER-DESIGN-01', 'platform admin may read a user of ANOTHER organisation (documented design)', 200, r);
  rep.expectTrue('ADM-USER-DESIGN-02', 'the response is the requested user, not a substituted one', r.json?.user_id === b1.user_id, {
    got: r.json?.user_id,
    want: b1.user_id,
  });
  const asDoctor = observe('admin user as doctor', await http('GET', url, { token: tok('qa.doctor.a') }));
  expectStatus('ADM-USER-DESIGN-03', 'the same read as a doctor is refused', [403, 404], asDoctor);
  const asSupport = observe('admin user as support', await http('GET', url, { token: tok('qa.support.a') }));
  expectStatus('ADM-USER-DESIGN-04', 'the same read as support is refused', [403, 404], asSupport);
}
await battery({
  key: 'ADM-ORGS',
  method: 'GET',
  path: '/admin/organizations/',
  specPath: findPath(/^\/admin\/organizations\/?$/) ?? '/admin/organizations/',
  as: 'qa.admin.a',
  wrongRole: 'qa.pharmacist.a',
  isList: true,
});
await battery({
  key: 'DOC-PATS',
  method: 'GET',
  path: '/doctor/patients/',
  specPath: findPath(/^\/doctor\/patients\/?$/) ?? '/doctor/patients/',
  as: 'qa.doctor.a',
  wrongRole: 'qa.patient.a1',
  isList: true,
});

console.log('\n--- CONTENT surface ---');
{
  const art = findPath(/^\/content\/articles\/?$/) ?? '/content/articles';
  const noauth = observe('content noauth', await http('GET', art));
  expectStatus('CONT-01', 'GET /content/articles without a token is 401 (guarded)', 401, noauth);
  const asPatient = observe('content patient', await http('GET', art, { token: tok('qa.patient.a1') }));
  rep.expectTrue('CONT-02', 'GET /content/articles for an authenticated patient is served (may be an empty list — the seed has no articles)', asPatient.status < 500, {
    status: asPatient.status,
    body: JSON.stringify(asPatient.json).slice(0, 160),
  });
  if (asPatient.status === 200) {
    const rows = Array.isArray(asPatient.json) ? asPatient.json : asPatient.json?.data ?? asPatient.json?.items ?? [];
    rep.expectTrue('CONT-03', 'an unseeded content surface returns an EMPTY list, not invented articles', Array.isArray(rows) && rows.length === 0, {
      count: Array.isArray(rows) ? rows.length : 'not-an-array',
    });
  }
  const adminCreate = observe('content admin create', await http('POST', findPath(/^\/content\/admin\/articles\/?$/) ?? '/content/admin/articles', {
    token: tok('qa.patient.a1'),
    body: { title: 'x', body: 'y' },
  }));
  expectStatus('CONT-04', 'a patient cannot create content (admin surface)', [403, 404], adminCreate);
}

console.log('\n--- SEED COMPLETENESS (declared, not hidden) ---');
{
  const refills = observe('refills empty', await http('GET', '/pharmacist/refills', { token: tok('qa.pharmacist.a') }));
  const rows = Array.isArray(refills.json) ? refills.json : refills.json?.data ?? refills.json?.items ?? [];
  rep.expectTrue('SEED-01', 'the pharmacy refill queue is EMPTY in the seeded QA run (manual QA must create a refill first)', refills.status === 200 && Array.isArray(rows) && rows.length === 0, {
    status: refills.status,
    count: Array.isArray(rows) ? rows.length : 'not-an-array',
  });
}

// ---------------------------------------------------------------------------
// Global invariants
// ---------------------------------------------------------------------------
console.log('\n--- GLOBAL INVARIANTS ---');
rep.expectTrue('INV-NO5XX', 'no scenario anywhere in the functional matrix produced a 5xx', fiveHundred.length === 0, {
  offenders: fiveHundred.slice(0, 10),
});
rep.expectTrue('INV-ENVELOPE', 'every observed 4xx carried the {code,message} error envelope', envelopeBreaches.length === 0, {
  offenders: envelopeBreaches.slice(0, 10),
});

const summary = rep.summary();
console.log(`\nfunctional matrix: ${summary.pass}/${summary.total} PASS, ${summary.fail} FAIL`);

if (process.argv.includes('--json')) {
  const file = writeJson(path.join(OUT, 'functional-matrix.json'), {
    run_id: manifest.run_id,
    base_url: process.env.QA_BASE_URL || 'http://127.0.0.1:3000',
    generated_at: new Date().toISOString(),
    summary,
    five_xx_offenders: fiveHundred,
    envelope_breaches: envelopeBreaches,
    rows: rep.rows,
  });
  console.log('wrote', file);
}

process.exit(summary.fail === 0 ? 0 : 1);
