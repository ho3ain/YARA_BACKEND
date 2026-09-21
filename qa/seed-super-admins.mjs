/**
 * YARA SUPER-ADMIN FOUNDATION — bootstrap/repair seeder for the two real
 * SUPER_ADMIN accounts.
 *
 * WHY A SEPARATE FILE: the QA harness (seed-qa-accounts.mjs) is disposable,
 * run-tagged and REFUSES production; this seeder is the opposite — a
 * deterministic, idempotent production bootstrap for two named platform
 * owners. It reuses the SAME official primitives (qa/lib.mjs: real PostgreSQL
 * connection + bcrypt(password + salt, 12) hashing identical to AuthService),
 * so there is no parallel authentication mechanism.
 *
 * SAFETY PROPERTIES
 * - NO hardcoded password anywhere: the initial password comes ONLY from the
 *   SUPER_ADMIN_SEED_PASSWORD environment variable and is never printed,
 *   logged or written to disk. Missing/weak env → hard stop before any write.
 * - Idempotent: existing accounts are repaired in place (role/status), never
 *   duplicated (email is UNIQUE); re-running is a no-op when already correct.
 * - Transaction-safe: all writes commit atomically or not at all.
 * - Deterministic: default emails are the two platform owners; overridable
 *   via SUPER_ADMIN_EMAILS (comma-separated). phone_number (NOT NULL UNIQUE
 *   in auth.users) is derived deterministically from the email in the
 *   reserved, unassigned +999 prefix space — overridable via
 *   SUPER_ADMIN_SEED_PHONES; a collision retries with a random tail.
 * - Audited: every create/repair writes a real audit.medical_audit_log row
 *   with the provisioned account as the actor of record (bootstrap has no
 *   earlier actor; the row states the harness explicitly).
 *
 * The accounts are created ACTIVE with must_change_password=false on purpose:
 * the product has NO self-service password-change surface yet, so forcing a
 * change would lock the owners out of their own bootstrap. Rotate via the
 * official auth surface once it exists.
 *
 * USAGE
 *   SUPER_ADMIN_SEED_PASSWORD='...' node qa/seed-super-admins.mjs
 * Optional:
 *   SUPER_ADMIN_EMAILS=a@x.com,b@y.com
 *   SUPER_ADMIN_SEED_PHONES=+989...,+989...   (same order as emails)
 */
import crypto from 'node:crypto';

import { connectDb, hashPassword } from './lib.mjs';

const DEFAULT_EMAILS = [
  'hosseinkhorsandi7040@gmail.com',
  'mohammadnaziri749@gmail.com',
];

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const E164_RE = /^\+[1-9]\d{1,14}$/;

/** Deterministic reserved-prefix placeholder: +999 + 12 hex-derived digits. */
function derivedPhone(email) {
  const digest = crypto.createHash('sha256').update(email).digest('hex');
  const digits = digest.replace(/\D/g, '').padEnd(12, '0').slice(0, 12);
  return `+999${digits}`;
}

function randomPhone() {
  return `+999${crypto.randomInt(0, 1e12).toString().padStart(12, '0')}`;
}

function readEnvList(name, fallback) {
  const raw = (process.env[name] || '').trim();
  if (!raw) return fallback;
  return raw.split(',').map((part) => part.trim()).filter(Boolean);
}

async function main() {
  const password = process.env.SUPER_ADMIN_SEED_PASSWORD || '';
  if (password.length < 12) {
    console.error(
      'REFUSING to run: SUPER_ADMIN_SEED_PASSWORD must be set (>= 12 chars) ' +
        'in the environment. The password is never hardcoded, printed or ' +
        'stored anywhere except the bcrypt hash in auth.users.',
    );
    process.exit(1);
  }

  const emails = readEnvList('SUPER_ADMIN_EMAILS', DEFAULT_EMAILS);
  const phones = readEnvList('SUPER_ADMIN_SEED_PHONES', []);
  for (const email of emails) {
    if (!EMAIL_RE.test(email)) {
      console.error(`REFUSING to run: invalid email in list: ${email}`);
      process.exit(1);
    }
  }

  const pool = connectDb();
  const tx = await pool.connect();
  const summary = [];
  try {
    await tx.query('BEGIN');
    await tx.query(`SET LOCAL statement_timeout = '30s'`);

    for (const [i, email] of emails.entries()) {
      const existing = await tx.query(
        `SELECT user_id, role, status FROM auth.users WHERE email = $1`,
        [email],
      );

      if (existing.rows.length > 0) {
        const row = existing.rows[0];
        const needsRepair =
          row.role !== 'super_admin' || row.status !== 'active';
        if (needsRepair) {
          await tx.query(
            `UPDATE auth.users
                SET role = 'super_admin', status = 'active', updated_at = now()
              WHERE user_id = $1`,
            [row.user_id],
          );
        }
        await audit(tx, row.user_id, needsRepair ? 'repaired' : 'verified');
        summary.push(`${email}: ${needsRepair ? 'REPAIRED → super_admin/active' : 'already super_admin/active (no change)'}`);
        continue;
      }

      const { salt, password_hash } = await hashPassword(password);
      let userId = null;
      // phone_number is NOT NULL + UNIQUE; retry on collision with a random
      // reserved-prefix tail (a derived placeholder colliding with a real
      // number is astronomically unlikely, but never fatal either).
      for (let attempt = 0; attempt < 5 && !userId; attempt += 1) {
        const phone =
          attempt === 0
            ? phones[i] || derivedPhone(email)
            : randomPhone();
        if (!E164_RE.test(phone)) {
          throw new Error(`Invalid phone for ${email}: ${phone}`);
        }
        try {
          const created = await tx.query(
            `INSERT INTO auth.users
               (email, phone_number, password_hash, salt, role, status,
                onboarding_completed, must_change_password)
             VALUES ($1, $2, $3, $4, 'super_admin', 'active', true, false)
             RETURNING user_id`,
            [email, phone, password_hash, salt],
          );
          userId = created.rows[0].user_id;
        } catch (err) {
          const isPhoneCollision =
            err?.code === '23505' &&
            String(err?.constraint || err?.message || '').includes('phone');
          if (!isPhoneCollision) throw err;
        }
      }
      if (!userId) {
        throw new Error(`Could not allocate a unique phone_number for ${email}`);
      }
      await audit(tx, userId, 'created');
      summary.push(`${email}: CREATED as super_admin/active`);
    }

    await tx.query('COMMIT');
    console.log('[seed-super-admins] transaction COMMITTED');
    for (const line of summary) console.log(`  - ${line}`);
    console.log(
      '[seed-super-admins] done. The password was read from the environment only.',
    );
  } catch (err) {
    await tx.query('ROLLBACK').catch(() => undefined);
    console.error('[seed-super-admins] ROLLED BACK:', err.message);
    process.exitCode = 1;
  } finally {
    tx.release();
    await pool.end();
  }
}

async function audit(tx, userId, actionTaken) {
  await tx.query(
    `INSERT INTO audit.medical_audit_log
       (performed_by, action, entity_type, entity_id, result, payload)
     VALUES ($1, $2, 'auth_user', $1, 'success', $3)`,
    [
      userId,
      `super_admin_seed.${actionTaken}`,
      JSON.stringify({
        harness: 'qa/seed-super-admins.mjs',
        role: 'super_admin',
        action_taken: actionTaken,
      }),
    ],
  );
}

await main();
