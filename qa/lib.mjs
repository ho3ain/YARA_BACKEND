/**
 * Shared helpers for the YARA release-verification QA harness.
 *
 * RELEASE-VERIFICATION Stage 2 / Stage 4.
 *
 * Everything here talks to the REAL stack: a real PostgreSQL database, real
 * bcrypt password hashing identical to AuthService, and real HTTP against a
 * running Nest instance. There is no mocking and no simulated response.
 *
 * Safety: every entry point refuses to run when NODE_ENV=production, so this
 * harness cannot be used to create accounts or mutate data in a production
 * deployment.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import pg from 'pg';

const require = createRequire(import.meta.url);
const bcrypt = require('bcrypt');

export const REPO_ROOT = path.resolve(import.meta.dirname, '..');

export function assertNotProduction(stage) {
  const env = (process.env.NODE_ENV || '').trim().toLowerCase();
  if (env === 'production' || env === 'prod') {
    throw new Error(
      `REFUSING to run ${stage}: NODE_ENV=${env}. This harness is for ` +
        'non-production verification environments only.',
    );
  }
}

/** Reads KEY=VALUE lines from the backend .env without echoing secrets. */
export function loadDotEnv(file = path.join(REPO_ROOT, '.env')) {
  const out = {};
  if (!fs.existsSync(file)) return out;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/i);
    if (m) out[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
  return out;
}

export function connectDb(overrides = {}) {
  const env = { ...loadDotEnv(), ...overrides };
  return new pg.Pool({
    host: env.DB_HOST || '127.0.0.1',
    port: Number(env.DB_PORT || 5432),
    user: env.DB_USERNAME || 'postgres',
    password: env.DB_PASSWORD || '',
    database: env.DB_NAME || 'salamat_application',
    max: 4,
  });
}

/** Mirrors AuthService: bcrypt(password + salt, 12), salt stored per user. */
export async function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const password_hash = await bcrypt.hash(password + salt, 12);
  return { salt, password_hash };
}

export const BASE_URL = process.env.QA_BASE_URL || 'http://127.0.0.1:3000';

export async function http(method, urlPath, { token, body, headers = {}, raw = false } = {}) {
  const res = await fetch(BASE_URL + urlPath, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* non-JSON body is a legitimate outcome for some routes */
  }
  return {
    status: res.status,
    ok: res.ok,
    json,
    text: raw ? text : undefined,
    headers: res.headers,
  };
}

/** A syntactically valid JWT signed with the WRONG secret. */
export function forgedToken(payload = { sub: crypto.randomUUID(), role: 'admin' }) {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const head = b64({ alg: 'HS256', typ: 'JWT' });
  const body = b64({ ...payload, iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 3600 });
  const sig = crypto.createHmac('sha256', 'not-the-real-secret').update(`${head}.${body}`).digest('base64url');
  return `${head}.${body}.${sig}`;
}

/** Takes a real token and corrupts only the signature. */
export function tamperedToken(token) {
  const parts = token.split('.');
  if (parts.length !== 3) return token;
  const flipped = parts[2].slice(0, -2) + (parts[2].slice(-2) === 'AA' ? 'BB' : 'AA');
  return `${parts[0]}.${parts[1]}.${flipped}`;
}

// ---------------------------------------------------------------------------
// Reporting. Every check records a verdict plus the evidence that produced it,
// so a PASS is always traceable to an observed status code and never asserted
// from intent.
// ---------------------------------------------------------------------------
export function createReporter(suite) {
  const rows = [];
  let pass = 0;
  let fail = 0;

  const record = (id, name, expected, actual, ok, evidence) => {
    rows.push({ suite, id, name, expected, actual, verdict: ok ? 'PASS' : 'FAIL', evidence });
    if (ok) pass += 1;
    else fail += 1;
    const mark = ok ? 'PASS' : 'FAIL';
    console.log(`[${mark}] ${id} ${name}\n        expected=${expected} actual=${actual}`);
    if (!ok && evidence) console.log(`        evidence=${JSON.stringify(evidence).slice(0, 400)}`);
  };

  return {
    rows,
    record,
    expectStatus(id, name, res, expected, evidence) {
      const ok = Array.isArray(expected) ? expected.includes(res.status) : res.status === expected;
      record(id, name, Array.isArray(expected) ? expected.join('|') : String(expected), String(res.status), ok, evidence ?? { body: res.json });
      return ok;
    },
    expectTrue(id, name, condition, evidence) {
      record(id, name, 'true', String(Boolean(condition)), Boolean(condition), evidence);
      return Boolean(condition);
    },
    summary() {
      return { suite, total: rows.length, pass, fail };
    },
  };
}

export function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
  return file;
}

/**
 * POST /auth/login, waiting out a 429 instead of failing on it.
 *
 * The login handler is throttled (100/min per tracker). The security matrix
 * deliberately exhausts that budget in RATE-001, so a harness started within the
 * same minute observes 429 for EVERY account and would report a bogus
 * "all QA accounts fail to authenticate" regression. Observed for real: 10/10
 * accounts returned 429 purely because the previous run had just finished.
 *
 * Honoring the server's own `retry-after` makes the harness self-healing. It
 * never weakens an assertion — a 429 that survives every wait is still reported
 * as a failure, and the number of waits is recorded as evidence.
 */
export async function loginWithBackoff(email, password, { maxWaits = 4, onWait } = {}) {
  let waits = 0;
  let waitedSeconds = 0;
  for (;;) {
    const res = await http('POST', '/auth/login', { body: { email, password } });
    if (res.status !== 429 || waits >= maxWaits) {
      return { ...res, throttle_waits: waits, throttle_waited_seconds: waitedSeconds };
    }
    const advertised = Number(res.headers?.get?.('retry-after'));
    const seconds = Math.min(Math.max(Number.isFinite(advertised) ? advertised + 1 : 61, 1), 90);
    waits += 1;
    waitedSeconds += seconds;
    if (onWait) onWait({ email, waits, seconds });
    await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
  }
}
