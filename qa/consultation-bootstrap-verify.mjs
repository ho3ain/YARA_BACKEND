/**
 * BOOTSTRAP-001 — regression gate for the consultation page on a PLAIN
 * migrations-only database (no QA seed).
 *
 * Reproduces the two production-like failures that the QA seed used to hide:
 *   1. GET /consultation-commerce/entitlements -> 500
 *      `null value in column "quota_id" ... violates not-null constraint`
 *   2. GET /service-catalog/service-info -> 503 SERVICE_TYPE_NOT_CONFIGURED
 *      (and the follow-on PRICING_NOT_CONFIGURED / SLA / SAFETY errors)
 *
 * It creates ONE deterministic local QA patient, logs in with a REAL JWT and
 * calls the real endpoints. No mock, no fabricated policy, no secret printed.
 */
import pg from 'pg';

import { loadDotEnv, hashPassword } from './lib.mjs';

const dot = loadDotEnv();
const BASE = process.env.QA_BASE_URL ?? 'http://127.0.0.1:3100';
const PASS = process.env.QA_PASSWORD ?? 'YaraConsultationQA!234';
const EMAIL = 'bootstrap-check@yara.local';
const PHONE = '+989990399990';
const USER_ID = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';

const DB = {
  host: process.env.QA_DB_HOST ?? dot.DB_HOST ?? '127.0.0.1',
  port: Number(process.env.QA_DB_PORT ?? dot.DB_PORT ?? 5432),
  user: process.env.QA_DB_USERNAME ?? dot.DB_USERNAME ?? 'postgres',
  password: process.env.QA_DB_PASSWORD ?? dot.DB_PASSWORD ?? '',
  database: process.env.QA_DB_NAME ?? 'yara_repro',
};

const checks = [];
function check(id, name, ok, detail = null) {
  checks.push({ id, name, verdict: ok ? 'PASS' : 'FAIL', detail });
  console.log(
    `[${ok ? 'PASS' : 'FAIL'}] ${id} ${name}${ok ? '' : ` :: ${JSON.stringify(detail).slice(0, 400)}`}`,
  );
}

async function request(method, path, { token, body } = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = { raw: text }; }
  return { status: res.status, json };
}

async function ensurePatient(pool) {
  const { salt, password_hash: passwordHash } = await hashPassword(PASS);
  await pool.query(
    `INSERT INTO auth.users
       (user_id, email, phone_number, password_hash, salt, role, status,
        onboarding_completed, terms_accepted_at, terms_version,
        preferred_language, timezone, must_change_password,
        invited_by, first_name, last_name, failed_login_count,
        password_changed_at)
     VALUES ($1,$2,$3,$4,$5,'patient','active',true,now(),'qa-1','fa',
        'Asia/Tehran',false,NULL,'بیمار','تست بوتاسترپ',0,NULL)
     ON CONFLICT (user_id) DO UPDATE SET
       email=EXCLUDED.email, phone_number=EXCLUDED.phone_number,
       password_hash=EXCLUDED.password_hash, salt=EXCLUDED.salt,
       role='patient', status='active', onboarding_completed=true,
       must_change_password=false, failed_login_count=0`,
    [USER_ID, EMAIL, PHONE, passwordHash, salt],
  );
  await pool.query(
    `INSERT INTO user_profiles.patients
       (patient_id, user_id, first_name, last_name, is_self,
        preferred_language, timezone, status)
     VALUES ($1,$2,'بیمار','تست بوتاسترپ',true,'fa','Asia/Tehran','active')
     ON CONFLICT (patient_id) DO NOTHING`,
    ['bbbbbbbb-cccc-4ddd-8eee-ffffffffffff', USER_ID],
  );
}

async function main() {
  const pool = new pg.Pool(DB);
  try {
    await ensurePatient(pool);

    const defaultRes = await pool.query(
      `SELECT column_default AS value FROM information_schema.columns
        WHERE table_schema='consultation_commerce'
          AND table_name='free_trial_quotas' AND column_name='quota_id'`,
    );
    check(
      'BOOT-01',
      'free_trial_quotas.quota_id has a server-side UUID default',
      Boolean(defaultRes.rows[0]?.value),
      defaultRes.rows[0] ?? null,
    );

    const typeRes = await pool.query(
      `SELECT active, validation_status, approval_status FROM service_case.service_types
        WHERE domain='pharmacist_services' AND key='text_consultation' AND version=1`,
    );
    check(
      'BOOT-02',
      'frozen text_consultation service type is active + validated',
      typeRes.rows[0]?.active === true &&
        typeRes.rows[0]?.validation_status === 'validated',
      typeRes.rows[0] ?? null,
    );

    const login = await request('POST', '/auth/login', {
      body: { email: EMAIL, password: PASS },
    });
    check('BOOT-03', 'real JWT login succeeds', login.status === 200, {
      status: login.status,
    });
    if (login.status !== 200 || !login.json?.access_token) {
      throw new Error('LOGIN_FAILED');
    }
    const token = login.json.access_token;

    const ent = await request('GET', '/consultation-commerce/entitlements', { token });
    check(
      'BOOT-04',
      'GET /consultation-commerce/entitlements is 200 (no quota_id 500)',
      ent.status === 200,
      { status: ent.status, body: ent.json },
    );
    check(
      'BOOT-05',
      'entitlements carry real zero balances + 27 open decisions',
      ent.status === 200 &&
        Number.isFinite(Number(ent.json?.cash_minor)) &&
        Array.isArray(ent.json?.open_decisions) &&
        ent.json.open_decisions.length === 27,
      ent.json,
    );

    const info = await request('GET', '/service-catalog/service-info', { token });
    check(
      'BOOT-06',
      'GET /service-catalog/service-info is 200 (no SERVICE_TYPE_NOT_CONFIGURED)',
      info.status === 200,
      { status: info.status, body: info.json },
    );
    check(
      'BOOT-07',
      'catalog exposes the owner-frozen tariff + decided SLA',
      info.status === 200 &&
        Number(info.json?.pricing?.amount_minor) === 500000 &&
        Number(info.json?.sla?.acceptance_due_minutes) === 30 &&
        Number(info.json?.sla?.first_response_due_minutes) === 15,
      info.json,
    );

    for (const [id, name, path] of [
      ['BOOT-08', 'GET /service-catalog/pricing', '/service-catalog/pricing'],
      ['BOOT-09', 'GET /service-catalog/sla', '/service-catalog/sla'],
      ['BOOT-10', 'GET /service-catalog/policies', '/service-catalog/policies'],
      ['BOOT-11', 'GET /consultation-commerce/wallet', '/consultation-commerce/wallet'],
    ]) {
      const res = await request('GET', path, { token });
      check(id, `${name} is 200`, res.status === 200, {
        status: res.status,
        body: res.json,
      });
    }
  } finally {
    await pool.end();
  }

  const fail = checks.filter((c) => c.verdict === 'FAIL').length;
  console.log(
    `[consultation-bootstrap] base=${BASE} total=${checks.length} pass=${checks.length - fail} fail=${fail}`,
  );
  if (fail > 0) process.exitCode = 1;
}

main().catch((error) => {
  console.error(`[consultation-bootstrap] FAILED: ${error.message}`);
  process.exitCode = 1;
});
