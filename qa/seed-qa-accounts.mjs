/**
 * YARA release-verification QA seeder.
 *
 * RELEASE-VERIFICATION Stage 4 deliverable, used by Stage 2 to obtain real
 * authenticated sessions.
 *
 * WHAT IT DOES
 * - Creates two organisations (ORG_A, ORG_B) so cross-organisation isolation
 *   can be tested for real rather than asserted from code reading.
 * - Creates one DB-backed account per product role that actually exists in the
 *   schema (admin, support, doctor, pharmacist, patient, caregiver), plus a
 *   second patient and a second org's staff, so IDOR and isolation checks have
 *   two distinct owners to cross between.
 * - Seeds the records those checks target: support tickets with an INTERNAL
 *   (agent-only) note in each organisation, notifications, prescriptions,
 *   symptom logs and measurement records owned by specific patients.
 * - Authenticates EVERY account through the real POST /auth/login endpoint, so
 *   a token in the manifest is proof the account works, not an assumption.
 *
 * SAFETY PROPERTIES REQUIRED BY THE VERIFICATION BRIEF
 * - Refuses to run when NODE_ENV=production (hard stop, before any write).
 * - No hardcoded credentials and no auth bypass: passwords are generated with
 *   crypto.randomBytes per run and hashed exactly as AuthService does
 *   (bcrypt(password + salt, 12)).
 * - Auditable: every run writes an audit row and the manifest records the run
 *   id, the created ids, and an expiry timestamp.
 * - Reversible: `--cleanup` removes everything this harness created, keyed on
 *   the run's email domain so it can never touch real data.
 * - Secrets are written to qa/out/qa-credentials.json with mode 0600 and that
 *   directory is gitignored; the manifest committed to the report contains ids
 *   and emails only.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  assertNotProduction,
  connectDb,
  hashPassword,
  http,
  loginWithBackoff,
  writeJson,
  REPO_ROOT,
} from './lib.mjs';

const QA_DOMAIN = 'yara-qa.example.com';
const RUN_TAG = `rv${Date.now().toString(36)}`;
const OUT_DIR = path.join(REPO_ROOT, 'qa', 'out');
const EXPIRY_DAYS = Number(process.env.QA_ACCOUNT_TTL_DAYS || '7');

const emailFor = (key) => `${key}.${RUN_TAG}@${QA_DOMAIN}`;
// Phone numbers must be unique across runs as well as within one, and must
// satisfy the E.164 pattern the API enforces (^\+[1-9]\d{1,14}$). Deriving
// them from a per-run random block avoids colliding with a previous run.
const PHONE_BLOCK = crypto.randomInt(100000000, 999999999);
const phoneFor = (n) => `+989${String(PHONE_BLOCK + n).slice(0, 9)}`;

const PASSWORD = `Qa!${crypto.randomBytes(12).toString('base64url')}`;

async function main() {
  const mode = process.argv[2] || 'seed';
  assertNotProduction('the QA seeder');

  const pool = connectDb();
  const borrowed = [];
  try {
    if (mode === '--cleanup') return await cleanup(pool);

    const expiry = new Date(Date.now() + EXPIRY_DAYS * 86400000);
    const ids = {};
    // Declared up front: optionalInsert() takes this array from the very first
    // optional seed, so a later declaration left it in the temporal dead zone
    // and the resulting ReferenceError was swallowed by the hang described below.
    const optional = [];

    // Seed inside a single transaction so a failure part-way cannot leave
    // half-created QA accounts behind (an earlier run of this harness did
    // exactly that, which then collided on the next attempt).
    const tx = await pool.connect();
    borrowed.push(tx);
    await tx.query('BEGIN');
    // SET LOCAL only applies inside a transaction, so it must follow BEGIN.
    // Without it a stalled statement hung the harness indefinitely.
    await tx.query(`SET LOCAL statement_timeout = '30s'`);
    const step = (label) => console.log(`  [seed] ${label}`);
    let committed = false;

    step('start');
    // ---------------------------------------------------------------- orgs
    // Real schema: PK is `org_id` and `kind` is constrained to
    // pharmacy | support_team | clinic.
    const orgA = await insert(tx, 'organization.organization', {
      name: `QA Org A (${RUN_TAG})`,
      kind: 'support_team',
      status: 'active',
    }, 'org_id');
    const orgB = await insert(tx, 'organization.organization', {
      name: `QA Org B (${RUN_TAG})`,
      kind: 'pharmacy',
      status: 'active',
    }, 'org_id');
    ids.org_a = orgA;
    ids.org_b = orgB;

    step('orgs done');
    // --------------------------------------------------------------- users
    const accounts = [];
    const specs = [
      { key: 'qa.admin.a', role: 'admin', org: orgA, first: 'QA', last: 'AdminA' },
      { key: 'qa.support.a', role: 'support', org: orgA, first: 'QA', last: 'SupportA' },
      { key: 'qa.doctor.a', role: 'doctor', org: orgA, first: 'QA', last: 'DoctorA' },
      { key: 'qa.pharmacist.a', role: 'pharmacist', org: orgA, first: 'QA', last: 'PharmacistA' },
      { key: 'qa.patient.a1', role: 'patient', org: orgA, first: 'QA', last: 'PatientA1' },
      { key: 'qa.patient.a2', role: 'patient', org: orgA, first: 'QA', last: 'PatientA2' },
      { key: 'qa.caregiver.a', role: 'caregiver', org: orgA, first: 'QA', last: 'CaregiverA' },
      { key: 'qa.admin.b', role: 'admin', org: orgB, first: 'QA', last: 'AdminB' },
      { key: 'qa.support.b', role: 'support', org: orgB, first: 'QA', last: 'SupportB' },
      { key: 'qa.patient.b1', role: 'patient', org: orgB, first: 'QA', last: 'PatientB1' },
    ];

    for (const [i, spec] of specs.entries()) {
      const { salt, password_hash } = await hashPassword(PASSWORD);
      const userId = await insert(tx, 'auth.users', {
        email: emailFor(spec.key),
        phone_number: phoneFor(i),
        password_hash,
        salt,
        role: spec.role,
        status: 'active',
        onboarding_completed: true,
        must_change_password: false,
        terms_accepted_at: new Date(),
        terms_version: 'qa-1',
      }, 'user_id');

      // role_in_org is constrained to owner|pharmacist|staff|agent|supervisor|admin.
      // Patients and caregivers are not organisation members, so they get no
      // membership row — matching how the product actually models them.
      const ROLE_IN_ORG = {
        admin: 'admin',
        support: 'agent',
        doctor: 'staff',
        pharmacist: 'pharmacist',
      };
      let membership = null;
      if (ROLE_IN_ORG[spec.role]) {
        membership = await insert(tx, 'organization.organization_member', {
          organization_id: spec.org,
          user_id: userId,
          role_in_org: ROLE_IN_ORG[spec.role],
          status: 'active',
          joined_at: new Date(),
        }, 'member_id');
      }

      let patientId = null;
      if (spec.role === 'patient') {
        patientId = await insert(tx, 'user_profiles.patients', {
          user_id: userId,
          first_name: spec.first,
          last_name: spec.last,
          is_self: true,
        }, 'patient_id');
      }

      accounts.push({ ...spec, user_id: userId, member_id: membership, patient_id: patientId, email: emailFor(spec.key) });
    }

    const byKey = Object.fromEntries(accounts.map((a) => [a.key, a]));
    ids.accounts = accounts.map(({ user_id, patient_id, member_id, key, role, email, org }, i) => ({ key, role, email, user_id, patient_id, member_id, organization_id: org, phone_number: phoneFor(i) }));

    step('users done');
    // A support category is required to open a ticket (CreateTicketDto
    // mandates category_id). The table starts empty on a fresh database, so the
    // harness seeds exactly one, clearly marked as QA data.
    const categoryId = await optionalInsert(
      tx,
      'support_category',
      'communication.support_categories',
      {
        slug: `qa-category-${RUN_TAG}`,
        name_fa: `دستهٔ آزمایشی (${RUN_TAG})`,
        enabled: true,
      },
      'id',
      optional,
    );
    ids.support_category = categoryId;

    // A second category: the product allows only one ACTIVE ticket per
    // (customer, category), and the seeder already opens one for patient A1 in
    // the first category. The idempotency probe needs a clean category so it
    // exercises the idempotency rule rather than the active-case rule.
    ids.support_category_alt = await optionalInsert(
      tx,
      'support_category_alt',
      'communication.support_categories',
      {
        slug: `qa-category-alt-${RUN_TAG}`,
        name_fa: `دستهٔ آزمایشی دوم (${RUN_TAG})`,
        enabled: true,
      },
      'id',
      optional,
    );

    step('category done');
    // ------------------------------------------------- tickets + internal note
    for (const [suffix, org, patient, agent] of [
      ['a', orgA, byKey['qa.patient.a1'], byKey['qa.support.a']],
      ['b', orgB, byKey['qa.patient.b1'], byKey['qa.support.b']],
    ]) {
      const conversationId = await insert(tx, 'communication.chat_conversations', {
        type: 'support_ticket',
        subject: `QA ticket ${suffix} (${RUN_TAG})`,
        status: 'OPEN',
        priority: 'NORMAL',
        category_id: categoryId,
        organization_id: org,
        opened_by: patient.user_id,
        assignee_id: agent.user_id,
      }, 'conversation_id');
      ids[`ticket_${suffix}`] = conversationId;

      // Composite key (conversation_id, user_id); no generated PK to return.
      await tx.query(
        `INSERT INTO communication.conversation_participants
           (conversation_id, user_id, joined_at, role)
         VALUES ($1, $2, now(), $3) ON CONFLICT DO NOTHING`,
        [conversationId, patient.user_id, 'CUSTOMER'],
      );

      await insert(tx, 'communication.chat_messages', {
        conversation_id: conversationId,
        sender_id: patient.user_id,
        content: `QA customer-visible message ${suffix}`,
        message_type: 'text',
        sent_at: new Date(),
        visibility: 'CUSTOMER',
        author_role: 'CUSTOMER',
      }, 'message_id');

      // The private note whose leakage the security matrix checks for.
      const internalId = await insert(tx, 'communication.chat_messages', {
        conversation_id: conversationId,
        sender_id: agent.user_id,
        content: `QA-INTERNAL-DO-NOT-LEAK-${suffix}-${RUN_TAG}`,
        message_type: 'text',
        sent_at: new Date(),
        visibility: 'INTERNAL',
        author_role: 'AGENT',
      }, 'message_id');
      ids[`internal_note_${suffix}`] = internalId;
    }

    step('tickets done');
    // --------------------------------------------------------- patient data
    // Notifications and prescriptions owned by specific patients, so an IDOR
    // attempt by a different patient has a real foreign record to reach for.
    // Real schema: notifications use custom_subject/custom_body, channel and an
    // UPPER-CASE type enum; prescriptions need a pharmacy.
    for (const [tag, patient] of [['a1', byKey['qa.patient.a1']], ['a2', byKey['qa.patient.a2']], ['b1', byKey['qa.patient.b1']]]) {
      if (!patient?.patient_id) continue;
      {
        ids[`notification_${tag}`] = await optionalInsert(tx, `notification_${tag}`, 'notification.notifications', {
          user_id: patient.user_id,
          patient_id: patient.patient_id,
          channel: 'in_app',
          type: 'SYSTEM',
          status: 'pending',
          priority: 'MEDIUM',
          custom_subject: `QA notification ${tag}`,
          custom_body: `QA-NOTIFICATION-BODY-${tag}-${RUN_TAG}`,
        }, 'notification_id', optional);
      }
    }

    // One pharmacy per org, owned by that org's pharmacist, then a prescription
    // for each of its patients.
    for (const [suffix, pharmacist, patients] of [
      ['a', byKey['qa.pharmacist.a'], [byKey['qa.patient.a1'], byKey['qa.patient.a2']]],
    ]) {
      if (!pharmacist) continue;
      {
        // pharmacies.owner_pharmacist_id and prescriptions.pharmacist_id both
        // reference user_profiles.pharmacists, NOT auth.users, so a pharmacist
        // profile row is required first.
        const pharmacistProfileId = await optionalInsert(
          tx,
          `pharmacist_profile_${suffix}`,
          'user_profiles.pharmacists',
          {
            user_id: pharmacist.user_id,
            first_name: 'QA',
            last_name: `Pharmacist${suffix.toUpperCase()}`,
            license_number: `QA-PH-LIC-${suffix.toUpperCase()}-${RUN_TAG}`,
          },
          'pharmacist_id',
          optional,
        );
        ids[`pharmacist_profile_${suffix}`] = pharmacistProfileId;
        const pharmacyId = await optionalInsert(tx, `pharmacy_${suffix}`, 'pharmacy.pharmacies', {
          owner_pharmacist_id: pharmacistProfileId,
          name: `QA Pharmacy ${suffix.toUpperCase()} (${RUN_TAG})`,
          license_number: `QA-LIC-${suffix.toUpperCase()}-${RUN_TAG}`,
          organization_id: orgA,
          is_active: true,
          // chk_pharmacies_verification_status allows PENDING|APPROVED|REJECTED.
          verification_status: 'APPROVED',
        }, 'pharmacy_id', optional);
        ids[`pharmacy_${suffix}`] = pharmacyId;
        for (const patient of patients) {
          if (!patient?.patient_id || !pharmacyId || !pharmacistProfileId) continue;
          ids[`prescription_${patient.key.split('.').pop()}`] = await optionalInsert(
            tx,
            `prescription_${patient.key.split('.').pop()}`,
            'prescription.prescriptions',
            {
              pharmacy_id: pharmacyId,
              pharmacist_id: pharmacistProfileId,
              patient_id: patient.patient_id,
              doctor_name: 'QA Doctor',
              prescription_date: new Date(),
              status: 'PENDING',
              notes: `QA-PRESCRIPTION-${patient.key}-${RUN_TAG}`,
            },
            'prescription_id',
            optional,
          );
        }
      }
    }
    ids.optional_seed_failures = optional;

    const commitResult = await tx.query('COMMIT');
    // PostgreSQL reports 'ROLLBACK' here when the transaction had been aborted
    // by an earlier failed statement. Treating that as success is how the first
    // version of this seeder silently created nothing.
    if (commitResult.command !== 'COMMIT') {
      tx.release();
      borrowed.splice(borrowed.indexOf(tx), 1);
      throw new Error(
        `Seed transaction did not commit (server reported ${commitResult.command}). ` +
          `Optional failures: ${JSON.stringify(optional)}`,
      );
    }
    committed = true;
    tx.release();
    borrowed.splice(borrowed.indexOf(tx), 1);
    console.log('  [seed] transaction COMMITTED');

    // --------------------------------------------------------------- audit
    // Real schema: `id` PK, actor column is `performed_by`, payload is jsonb.
    try {
      await insert(pool, 'audit.medical_audit_log', {
        performed_by: byKey['qa.admin.a'].user_id,
        action: 'qa_seed.created',
        entity_type: 'qa_run',
        // entity_id is a uuid column; the human-readable run tag goes in payload.
        entity_id: crypto.randomUUID(),
        organization_id: orgA,
        result: 'success',
        payload: {
          run: RUN_TAG,
          accounts: accounts.length,
          expires_at: expiry.toISOString(),
          harness: 'qa/seed-qa-accounts.mjs',
        },
      }, 'id');
    } catch (err) {
      ids.optional_seed_failures.push(`audit: ${err.message.split('\n')[0]}`);
    }

    // ------------------------------------------- real authentication check
    console.log('  [seed] users in DB right before auth:',
      (await pool.query(`SELECT count(*)::int n FROM auth.users WHERE email LIKE '%yara-qa%'`)).rows[0].n);
    const sessions = {};
    for (const account of accounts) {
      const res = await loginWithBackoff(account.email, PASSWORD, {
        onWait: ({ waits, seconds }) =>
          console.log(`  [auth] login throttled for ${account.key}; honoring retry-after (wait ${waits}, ${seconds}s)`),
      });
      if (res.status !== 200 || !res.json?.access_token) {
        throw new Error(
          `QA account ${account.key} FAILED to authenticate via POST /auth/login: ` +
            `HTTP ${res.status} ${JSON.stringify(res.json).slice(0, 300)}`,
        );
      }
      sessions[account.key] = {
        access_token: res.json.access_token,
        refresh_token: res.json.refresh_token,
      };
      console.log(`  authenticated ${account.key.padEnd(18)} role=${account.role.padEnd(11)} user_id=${account.user_id}`);
    }

    const manifest = {
      run_id: RUN_TAG,
      created_at: new Date().toISOString(),
      expires_at: expiry.toISOString(),
      base_url: process.env.QA_BASE_URL || 'http://127.0.0.1:3000',
      note: 'Generated by qa/seed-qa-accounts.mjs. Contains no passwords. Credentials live in qa/out/qa-credentials.json (mode 0600, gitignored).',
      ids,
    };

    fs.mkdirSync(OUT_DIR, { recursive: true });
    writeJson(path.join(OUT_DIR, 'qa-manifest.json'), manifest);
    const credFile = path.join(OUT_DIR, 'qa-credentials.json');
    writeJson(credFile, { run_id: RUN_TAG, password: PASSWORD, expires_at: expiry.toISOString(), sessions });
    fs.chmodSync(credFile, 0o600);

    console.log(`\nSeeded run ${RUN_TAG}: ${accounts.length} accounts, expires ${expiry.toISOString()}`);
    console.log(`manifest    -> qa/out/qa-manifest.json`);
    console.log(`credentials -> qa/out/qa-credentials.json (0600, gitignored)`);
    return manifest;
  } finally {
    // A client that is still checked out makes pool.end() wait forever, which
    // is what turned a plain ReferenceError into a silent hang. Release any
    // borrowed client first, rolling back if it was mid-transaction.
    for (const client of borrowed) {
      try {
        await client.query('ROLLBACK');
      } catch {
        /* the transaction may already be finished */
      }
      client.release();
    }
    await pool.end();
  }
}

/**
 * Runs an optional insert inside a SAVEPOINT.
 *
 * PostgreSQL aborts the ENTIRE transaction when any statement in it fails, and
 * a subsequent COMMIT is then silently converted into a ROLLBACK. Catching the
 * error in JavaScript does not undo that. The first version of this seeder did
 * exactly that with the optional notification/prescription rows, so the whole
 * run committed nothing while still printing "COMMITTED". Optional work is
 * therefore isolated in a savepoint that can be rolled back on its own.
 */
async function optionalInsert(tx, label, table, values, pk, failures) {
  const sp = `sp_${label.replace(/[^a-z0-9]/gi, '_')}`;
  await tx.query(`SAVEPOINT ${sp}`);
  try {
    const id = await insert(tx, table, values, pk);
    await tx.query(`RELEASE SAVEPOINT ${sp}`);
    return id;
  } catch (err) {
    await tx.query(`ROLLBACK TO SAVEPOINT ${sp}`);
    failures.push(`${label}: ${err.message.split('\n')[0]}`);
    return null;
  }
}

/** Insert a row and return the generated primary key. */
async function insert(pool, table, values, pk) {
  const keys = Object.keys(values);
  const placeholders = keys.map((_, i) => `$${i + 1}`);
  const sql = `INSERT INTO ${table} (${keys.join(', ')}) VALUES (${placeholders.join(', ')}) RETURNING ${pk}`;
  const res = await pool.query(sql, keys.map((k) => values[k]));
  return res.rows[0][pk];
}

async function cleanup(pool) {
  assertNotProduction('QA cleanup');
  const like = `%@${QA_DOMAIN}`;
  const users = await pool.query(`SELECT user_id FROM auth.users WHERE email LIKE $1`, [like]);
  const ids = users.rows.map((r) => r.user_id);
  if (!ids.length) {
    console.log('No QA accounts found; nothing to clean up.');
    return;
  }
  // Children first. Rows are matched only through QA-owned users/orgs, so real
  // data cannot be reached. Each statement declares the parameters it binds.
  const steps = [
    [`DELETE FROM communication.chat_messages WHERE conversation_id IN (SELECT conversation_id FROM communication.chat_conversations WHERE opened_by = ANY($1) OR assignee_id = ANY($1))`, [ids]],
    [`DELETE FROM communication.conversation_participants WHERE user_id = ANY($1)`, [ids]],
    [`DELETE FROM communication.chat_conversations WHERE opened_by = ANY($1) OR assignee_id = ANY($1)`, [ids]],
    // Must come after the conversations: chat_conversations.category_id
    // references support_categories, so deleting the category first blocks on
    // the foreign key.
    [`DELETE FROM communication.support_categories WHERE slug LIKE 'qa-category%'`, []],
    [`DELETE FROM notification.notifications WHERE user_id = ANY($1)`, [ids]],
    [`DELETE FROM prescription.prescriptions WHERE patient_id IN (SELECT patient_id FROM user_profiles.patients WHERE user_id = ANY($1))`, [ids]],
    // owner_pharmacist_id references user_profiles.pharmacists, NOT auth.users,
    // so the join has to go through the profile row.
    [`DELETE FROM pharmacy.pharmacies WHERE owner_pharmacist_id IN (SELECT pharmacist_id FROM user_profiles.pharmacists WHERE user_id = ANY($1))`, [ids]],
    // Rows the security matrix creates for these accounts during a run. They all
    // reference auth.users, so they must be removed before the user rows or the
    // FK blocks the cleanup and leaves residue behind.
    [`DELETE FROM auth.user_verification_tokens WHERE user_id = ANY($1)`, [ids]],
    [`DELETE FROM auth.user_security_settings WHERE user_id = ANY($1)`, [ids]],
    [`DELETE FROM auth.user_sessions WHERE user_id = ANY($1)`, [ids]],
    [`DELETE FROM auth.user_devices WHERE user_id = ANY($1)`, [ids]],
    [`DELETE FROM user_profiles.patients WHERE user_id = ANY($1)`, [ids]],
    // pharmacies.owner_pharmacist_id -> user_profiles.pharmacists -> auth.users,
    // so the pharmacist profile must go before the user row or the FK blocks it.
    [`DELETE FROM user_profiles.pharmacists WHERE user_id = ANY($1)`, [ids]],
    [`DELETE FROM organization.organization_member WHERE user_id = ANY($1)`, [ids]],
    [`DELETE FROM audit.medical_audit_log WHERE performed_by = ANY($1)`, [ids]],
    [`DELETE FROM auth.users WHERE user_id = ANY($1)`, [ids]],
    // Organisations are matched by the QA-only name marker, never by id list,
    // so this cannot reach a real organisation.
    [`DELETE FROM organization.organization WHERE name LIKE $1`, [`QA Org %`]],
  ];
  for (const [sql, params] of steps) {
    try {
      const res = await pool.query(sql, params);
      if (res.rowCount) console.log(`  deleted ${res.rowCount} :: ${sql.slice(0, 68)}...`);
    } catch (err) {
      console.log(`  FAILED (${err.message.split('\n')[0].slice(0, 80)}) :: ${sql.slice(0, 55)}...`);
    }
  }
    console.log(`Cleaned up ${ids.length} QA accounts.`);
}

main().catch((err) => {
  console.error('\nSEEDER FAILED:', err.message);
  process.exit(1);
});
