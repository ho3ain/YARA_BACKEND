/**
 * Local/staging-only seed for panel login verification.
 *
 * Creates one synthetic, active auth user for every role in UserRole.
 * The password is generated randomly for each run and is written only to
 * qa/out/panel-credentials.json with mode 0600. It is never logged.
 *
 * This seed intentionally covers authentication and role/workspace mapping,
 * not professional verification or operational seed data. Patient and
 * caregiver accounts authenticate but have no panel workspace.
 *
 * Usage (never against production):
 *   npm run seed:panel-roles
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import {
  assertNotProduction,
  connectDb,
  hashPassword,
  REPO_ROOT,
} from './lib.mjs';

export const PANEL_ROLES = Object.freeze([
  'admin',
  'super_admin',
  'caregiver',
  'doctor',
  'patient',
  'pharmacist',
  'support',
]);

// Keep this map aligned with src/modules/auth/workspaces.ts.
export const PANEL_ROLE_WORKSPACES = Object.freeze({
  admin: ['admin'],
  super_admin: ['admin', 'support', 'pharmacy', 'doctor'],
  caregiver: [],
  doctor: ['doctor'],
  patient: [],
  pharmacist: ['pharmacy'],
  support: ['support'],
});

const QA_DOMAIN = 'yara-qa.example.com';
const CREDENTIALS_FILE = path.join(
  REPO_ROOT,
  'qa',
  'out',
  'panel-credentials.json',
);

export function panelEmail(role, runTag) {
  return `panel.${role}.${runTag}@${QA_DOMAIN}`;
}

/** Reserved +999 prefix keeps synthetic phones away from real phone space. */
export function panelPhone() {
  return `+999${crypto.randomInt(0, 1e12).toString().padStart(12, '0')}`;
}

export function panelPassword() {
  return `Panel!${crypto.randomBytes(18).toString('base64url')}`;
}

function isPhoneCollision(error) {
  return (
    error?.code === '23505' &&
    /phone/i.test(String(error?.constraint || error?.message || ''))
  );
}

function writeCredentials(file, credentials) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, JSON.stringify(credentials, null, 2), {
    mode: 0o600,
  });
  // Also tighten permissions when replacing an existing file.
  fs.chmodSync(file, 0o600);
}

async function main() {
  assertNotProduction('the panel role seed');

  const runTag = `${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`;
  const password = panelPassword();
  const pool = connectDb();
  let tx;

  try {
    tx = await pool.connect();
    await tx.query('BEGIN');
    await tx.query(`SET LOCAL statement_timeout = '30s'`);

    const accounts = [];
    for (const role of PANEL_ROLES) {
      const email = panelEmail(role, runTag);
      const { salt, password_hash } = await hashPassword(password);
      let userId = null;

      // Phone numbers are unique as well as emails. Retry only phone collisions;
      // never overwrite or repair an existing account.
      for (let attempt = 0; attempt < 5 && !userId; attempt += 1) {
        try {
          const inserted = await tx.query(
            `INSERT INTO auth.users
               (email, phone_number, password_hash, salt, role, status,
                onboarding_completed, must_change_password,
                terms_accepted_at, terms_version)
             VALUES ($1, $2, $3, $4, $5, 'active', true, false, now(), 'panel-qa-1')
             RETURNING user_id`,
            [email, panelPhone(), password_hash, salt, role],
          );
          userId = inserted.rows[0].user_id;
        } catch (error) {
          if (!isPhoneCollision(error) || attempt === 4) throw error;
        }
      }

      if (!userId) throw new Error(`Could not allocate a phone for ${role}`);
      accounts.push({
        role,
        email,
        user_id: userId,
        panel_workspaces: PANEL_ROLE_WORKSPACES[role],
      });
    }

    await tx.query('COMMIT');
    writeCredentials(CREDENTIALS_FILE, {
      environment: 'local-staging-only',
      run_tag: runTag,
      password,
      accounts,
    });

    console.log(`[seed-panel-roles] committed ${accounts.length} synthetic users`);
    console.log(
      `[seed-panel-roles] credentials written to ${CREDENTIALS_FILE} (mode 0600; password not logged)`,
    );
  } catch (error) {
    if (tx) await tx.query('ROLLBACK').catch(() => undefined);
    console.error(`[seed-panel-roles] rolled back: ${error.message}`);
    process.exitCode = 1;
  } finally {
    tx?.release();
    await pool.end();
  }
}

if (
  process.argv[1] &&
  process.argv[1].endsWith('seed-panel-roles.mjs')
) {
  main().catch((error) => {
    console.error(`[seed-panel-roles] failed: ${error.message}`);
    process.exitCode = 1;
  });
}
