/**
 * YARA CARE-CIRCLE DEMO seed — data for manually testing the Care Circle
 * module (connections, consents, permissions, care tasks, handovers,
 * calendar, notification mute) in the real app.
 *
 * WHAT IT BUILDS (all through the real API, so notifications/activity/
 * consent rows are exactly what the app produces):
 *   - One patient (Sara Ahmadi) and three caregivers with distinct access:
 *       • علی — full access (manage_care_tasks + logs/views), no expiry
 *       • مریم رضایی  — view-only access, relationship expires in 30 days
 *       • Reza — a PENDING invite (code printed; accept it in the app)
 *   - Care tasks in every state the UI renders: overdue, due today,
 *     completed, future high-priority, created-by-caregiver, and one
 *     completed-by-caregiver task WAITING for patient confirmation.
 *   - Two handovers: one acknowledged (history) and one pending for the
 *     view-only caregiver to acknowledge in the app.
 *   - The view-only connection starts MUTED (notification bell state).
 *
 * HOW TO LOG IN (app): the app uses phone + OTP. Enter a phone below and
 * read the code from the backend console (requires AUTH_OTP_CONSOLE=true
 * in the backend .env). The password exists for API/tooling login only.
 *
 * SAFETY
 *   - Hard-refuses production (NODE_ENV=production), like the QA harness.
 *   - Re-running is idempotent: existing demo identities/graph are reused
 *     and verified, never duplicated.
 *   - `--cleanup` removes everything (API revoke first, then SQL by the
 *     demo e-mail domain) and deletes the local state manifest.
 *
 * USAGE
 *   1) npm run migration:run          (schema must exist)
 *   2) npm run start:dev              (backend running, OTP console on)
 *   3) npm run seed:care-circle-demo
 *      node qa/seed-care-circle-demo.mjs --cleanup
 *
 * State (ids, invite code) is written to qa/out/care-circle-demo.json.
 * Password override: CARE_DEMO_PASSWORD (default is the documented demo
 * password below — local development only).
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  assertNotProduction,
  connectDb,
  hashPassword,
  http,
  loginWithBackoff,
  writeJson,
  REPO_ROOT,
} from './lib.mjs';

const PASSWORD = process.env.CARE_DEMO_PASSWORD || 'YaraDemo!234';
const DOMAIN = 'yara-demo.example.com';
const STATE_FILE = path.join(REPO_ROOT, 'qa', 'out', 'care-circle-demo.json');
const POLICY_VERSION = 'v1.1';

const PEOPLE = {
  patient: {
    email: `demo.patient@${DOMAIN}`,
    phone: '+989120000001',
    role: 'patient',
    first: 'سارا',
    last: 'محمدی',
    label: 'بیمار',
  },
  full: {
    email: `demo.ali@${DOMAIN}`,
    phone: '+989120000002',
    role: 'caregiver',
    first: 'علی',
    last: 'محمدی',
    label: 'همراه — دسترسی کامل (پسر بیمار)',
  },
  view: {
    email: `demo.maryam@${DOMAIN}`,
    phone: '+989120000003',
    role: 'caregiver',
    first: 'مریم',
    last: 'رضایی',
    label: 'همراه — فقط مشاهده (دختر بیمار)',
  },
  pending: {
    email: `demo.reza@${DOMAIN}`,
    phone: '+989120000004',
    role: 'caregiver',
    first: 'رضا',
    last: 'احمدی',
    label: 'همراه — دعوت در انتظار پذیرش (همسایه)',
  },
};

const PERMS_FULL = [
  'view_profile',
  'view_medications',
  'log_medications',
  'view_measurements',
  'log_measurements',
  'view_activities',
  'log_activities',
  'view_symptoms',
  'log_symptoms',
  'view_routines',
  'manage_care_tasks',
  'view_reports',
  'view_adherence',
];
const PERMS_VIEW = [
  'view_profile',
  'view_medications',
  'view_measurements',
  'view_symptoms',
  'view_routines',
  'view_reports',
];

const cleanup = process.argv.includes('--cleanup');
const pool = connectDb();

const state = fs.existsSync(STATE_FILE)
  ? JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'))
  : { people: {}, tasks: {}, handovers: {} };
const saveState = () => writeJson(STATE_FILE, state);

function mustOk(res, what, expected = [200, 201]) {
  if (!expected.includes(res.status)) {
    throw new Error(
      `${what} failed: HTTP ${res.status} ${JSON.stringify(res.json ?? res.text ?? '').slice(0, 400)}`,
    );
  }
  return res.json;
}

/** Create-or-reuse one demo user + profile; returns { user_id, profile_id }. */
async function ensurePerson(key, spec) {
  if (state.people[key]?.user_id) {
    const { rows } = await pool.query(
      'SELECT user_id FROM auth.users WHERE user_id = $1',
      [state.people[key].user_id],
    );
    if (rows.length) return state.people[key];
  }
  const { salt, password_hash } = await hashPassword(PASSWORD);
  // Match by e-mail first, then by phone: if this number was already used
  // for an OTP login, the auth flow auto-created a bare account for it and
  // phone_number is UNIQUE - inserting a second user would crash and, worse,
  // leave the person logging into the empty auto-created account forever.
  // Adopting that account (same user_id) makes seed order irrelevant.
  const existingUser = await pool.query(
    `SELECT user_id FROM auth.users
      WHERE email = $1 OR phone_number = $2
      ORDER BY (email = $1) DESC
      LIMIT 1`,
    [spec.email, spec.phone],
  );
  let user_id;
  if (existingUser.rows.length) {
    user_id = existingUser.rows[0].user_id;
    await pool.query(
      `UPDATE auth.users SET email = $2, password_hash = $3, salt = $4,
         phone_number = $5, role = $6, status = 'active',
         onboarding_completed = true, must_change_password = false
       WHERE user_id = $1`,
      [user_id, spec.email, password_hash, salt, spec.phone, spec.role],
    );
  } else {
    const inserted = await pool.query(
      `INSERT INTO auth.users
         (email, phone_number, password_hash, salt, role, status,
          onboarding_completed, must_change_password, terms_accepted_at, terms_version)
       VALUES ($1,$2,$3,$4,$5,'active',true,false,now(),'demo-1')
       RETURNING user_id`,
      [spec.email, spec.phone, password_hash, salt, spec.role],
    );
    user_id = inserted.rows[0].user_id;
  }
  let profile_id;
  if (spec.role === 'patient') {
    const existingP = await pool.query(
      'SELECT patient_id FROM user_profiles.patients WHERE user_id = $1 AND is_self = true',
      [user_id],
    );
    if (existingP.rows.length) {
      profile_id = existingP.rows[0].patient_id;
    } else {
      const p = await pool.query(
        `INSERT INTO user_profiles.patients (user_id, first_name, last_name, is_self)
         VALUES ($1,$2,$3,true) RETURNING patient_id`,
        [user_id, spec.first, spec.last],
      );
      profile_id = p.rows[0].patient_id;
    }
  } else {
    const existingC = await pool.query(
      'SELECT caregiver_id FROM user_profiles.caregivers WHERE user_id = $1',
      [user_id],
    );
    if (existingC.rows.length) {
      profile_id = existingC.rows[0].caregiver_id;
    } else {
      const c = await pool.query(
        `INSERT INTO user_profiles.caregivers (user_id, first_name, last_name)
         VALUES ($1,$2,$3) RETURNING caregiver_id`,
        [user_id, spec.first, spec.last],
      );
      profile_id = c.rows[0].caregiver_id;
    }
  }
  state.people[key] = { user_id, profile_id, email: spec.email, phone: spec.phone };
  saveState();
  return state.people[key];
}

const login = async (key) => {
  const res = await loginWithBackoff(PEOPLE[key].email, PASSWORD);
  if (res.status !== 200 || !res.json?.access_token) {
    throw new Error(`login ${key}: HTTP ${res.status} ${JSON.stringify(res.json).slice(0, 200)}`);
  }
  return res.json.access_token;
};

/** patient token → invite → caregiver accept → returns connection id. */
async function ensureConnection(patientToken, caregiverKey, perms, durationDays) {
  const existing = mustOk(
    await http('GET', '/connections', { token: patientToken }),
    'list connections',
  );
  const items = Array.isArray(existing) ? existing : (existing.items ?? []);
  const caregiverUserId = state.people[caregiverKey].user_id;
  const found = items.find(
    (c) =>
      c.counterparty_user_id === caregiverUserId ||
      c.acceptor_account_id === caregiverUserId,
  );
  if (found) return found.id;

  const caregiverToken = await login(caregiverKey);
  void caregiverToken;
  const reqBody = {
    connection_type: 'caregiver',
    target_type: 'patient',
    requested_permissions: perms,
    ...(durationDays ? { duration_days: durationDays } : {}),
  };
  const created = mustOk(
    await http('POST', '/connection-requests', { token: patientToken, body: reqBody }),
    `invite ${caregiverKey}`,
  );
  const accepted = mustOk(
    await http('POST', `/connection-requests/${created.id}/accept`, {
      token: await login(caregiverKey),
    }),
    `accept ${caregiverKey}`,
  );
  // Consent is the patient's separate act; grant exactly the reviewed set.
  mustOk(
    await http('PUT', `/relationship-consents/${accepted.id}`, {
      token: patientToken,
      body: { policy_version: POLICY_VERSION, permissions: perms },
    }),
    `consent ${caregiverKey}`,
  );
  return accepted.id;
}

async function ensurePendingInvite(patientToken, perms) {
  if (state.pending_invite?.id) {
    const res = await http('GET', `/connection-requests/${state.pending_invite.id}`, {
      token: patientToken,
    });
    if (res.status === 200 && res.json?.status === 'pending') {
      return state.pending_invite;
    }
  }
  const created = mustOk(
    await http('POST', '/connection-requests', {
      token: patientToken,
      body: {
        connection_type: 'caregiver',
        target_type: 'patient',
        requested_permissions: perms,
      },
    }),
    'create pending invite',
  );
  state.pending_invite = { id: created.id, code: created.code ?? created.invite_code };
  saveState();
  return state.pending_invite;
}

async function ensureTask(key, token, body, actions = []) {
  if (state.tasks[key]) {
    const res = await http('GET', `/care-tasks/${state.tasks[key]}`, { token });
    if (res.status === 200) {
      // Repair pass: re-apply idempotent assignments so a run that died
      // mid-actions converges instead of leaving a half-built task.
      for (const [method, suffix, actorToken, payload] of actions) {
        if (suffix !== '/assign') continue;
        mustOk(
          await http(method, `/care-tasks/${state.tasks[key]}${suffix}`, {
            token: actorToken,
            body: payload,
          }),
          `task ${key} repair ${suffix}`,
        );
      }
      return state.tasks[key];
    }
  }
  const created = mustOk(
    await http('POST', '/care-tasks', { token, body }),
    `create task ${key}`,
  );
  state.tasks[key] = created.id;
  saveState();
  for (const [method, suffix, actorToken, payload] of actions) {
    mustOk(
      await http(method, `/care-tasks/${created.id}${suffix}`, {
        token: actorToken,
        body: payload,
      }),
      `task ${key} ${suffix}`,
    );
  }
  return created.id;
}

async function ensureHandover(key, token, body, acknowledgeToken) {
  if (state.handovers[key]) {
    const res = await http('GET', `/care-handovers/${state.handovers[key]}`, { token });
    if (res.status === 200) return state.handovers[key];
  }
  const created = mustOk(
    await http('POST', '/care-handovers', { token, body }),
    `create handover ${key}`,
  );
  state.handovers[key] = created.id;
  saveState();
  if (acknowledgeToken) {
    mustOk(
      await http('POST', `/care-handovers/${created.id}/acknowledge`, {
        token: acknowledgeToken,
      }),
      `acknowledge handover ${key}`,
    );
  }
  return created.id;
}

async function doCleanup() {
  assertNotProduction('care-circle-demo cleanup');
  const like = `%@${DOMAIN}`;
  const { rows: users } = await pool.query(
    'SELECT user_id FROM auth.users WHERE email LIKE $1',
    [like],
  );
  const ids = users.map((r) => r.user_id);
  if (ids.length) {
    const q = (sql, params) => pool.query(sql, params).catch(() => undefined);
    await q(`DELETE FROM public.care_handovers WHERE patient_id IN
               (SELECT patient_id FROM user_profiles.patients WHERE user_id = ANY($1))`, [ids]);
    await q(`DELETE FROM public.care_tasks WHERE patient_id IN
               (SELECT patient_id FROM user_profiles.patients WHERE user_id = ANY($1))`, [ids]);
    await q(`DELETE FROM public.care_circle_notification_mutes WHERE connection_id IN
               (SELECT id FROM public.connections WHERE requester_person_id IN
                 (SELECT patient_id FROM user_profiles.patients WHERE user_id = ANY($1)))`, [ids]);
    await q(`DELETE FROM user_profiles.relationship_consents WHERE relationship_id IN
               (SELECT id FROM public.connections WHERE acceptor_account_id = ANY($1)
                   OR requester_person_id IN
                     (SELECT patient_id FROM user_profiles.patients WHERE user_id = ANY($1)))`, [ids]);
    await q(`DELETE FROM public.connections WHERE acceptor_account_id = ANY($1)
               OR requester_person_id IN
                 (SELECT patient_id FROM user_profiles.patients WHERE user_id = ANY($1))`, [ids]);
    await q(`DELETE FROM public.connection_requests WHERE requester_account_id = ANY($1)`, [ids]);
    await q(`DELETE FROM notification.notifications WHERE user_id = ANY($1)`, [ids]);
    await q(`DELETE FROM user_profiles.patients WHERE user_id = ANY($1)`, [ids]);
    await q(`DELETE FROM user_profiles.caregivers WHERE user_id = ANY($1)`, [ids]);
    await q(`DELETE FROM auth.users WHERE user_id = ANY($1)`, [ids]);
  }
  if (fs.existsSync(STATE_FILE)) fs.rmSync(STATE_FILE);
  console.log(`cleanup done (users removed: ${ids.length})`);
}

async function main() {
  assertNotProduction('care-circle-demo seed');
  if (cleanup) return doCleanup();

  for (const [key, spec] of Object.entries(PEOPLE)) {
    await ensurePerson(key, spec);
  }
  console.log('people ready');

  const patientToken = await login('patient');
  const fullToken = await login('full');
  const viewToken = await login('view');
  const patientId = state.people.patient.profile_id;
  const fullUserId = state.people.full.user_id;
  const viewUserId = state.people.view.user_id;

  const connFull = await ensureConnection(patientToken, 'full', PERMS_FULL, null);
  const connView = await ensureConnection(patientToken, 'view', PERMS_VIEW, 30);
  console.log('connections ready:', connFull, connView);

  const pending = await ensurePendingInvite(patientToken, PERMS_VIEW);
  console.log('pending invite code:', pending.code);

  // Muted view-only connection (bell state in the member detail screen).
  mustOk(
    await http('PUT', `/connections/${connView}/notification-mute`, {
      token: patientToken,
      body: { muted: true },
    }),
    'mute view connection',
  );

  const now = Date.now();
  const at = (h, m = 0, d = 0) => {
    const t = new Date(now);
    t.setDate(t.getDate() + d);
    t.setHours(h, m, 0, 0);
    return t.toISOString();
  };

  await ensureTask('overdue', patientToken, {
    patient_id: patientId,
    title: 'اندازه‌گیری فشار خون صبحگاهی',
    description: 'فشار سیستول و دیاستول ثبت شود؛ اگر سیستول بالای ۱۴۰ بود در توضیحات بنویسید.',
    task_type: 'measurement',
    priority: 'high',
    due_at: at(8),
  }, [['POST', '/assign', patientToken, { assigned_to_user_id: fullUserId }]]);

  await ensureTask('today', fullToken, {
    patient_id: patientId,
    title: 'پیاده‌روی سبک ۲۰ دقیقه‌ای',
    description: 'بعد از ناهار، با عصا و همراه بیمار.',
    task_type: 'activity',
    due_at: at(new Date(now).getHours() + 2),
  });

  await ensureTask('done', patientToken, {
    patient_id: patientId,
    title: 'مصرف ویتامین D هفتگی',
    task_type: 'medication',
    priority: 'normal',
    due_at: at(9, 0, -1),
  }, [
    ['POST', '/assign', patientToken, { assigned_to_user_id: fullUserId }],
    ['POST', '/complete', fullToken, {}],
  ]);

  await ensureTask('awaitingConfirm', patientToken, {
    patient_id: patientId,
    title: 'پایش علائم و تعویض پانسمان زخم پا',
    description: 'بررسی علائم عفونت و ثبت وضعیت: اول بیمار تأیید می‌کند، بعد همراه انجام‌شده اعلام می‌کند.',
    task_type: 'symptom',
    priority: 'high',
    patient_confirmation_required: true,
    due_at: at(10),
  }, [
    ['POST', '/assign', patientToken, { assigned_to_user_id: fullUserId }],
  ]);

  await ensureTask('future', patientToken, {
    patient_id: patientId,
    title: 'ویزیت دوره‌ای متخصص قلب',
    description: 'نوار قلب و آزمایش آخر همراه بیمار باشد.',
    task_type: 'appointment',
    priority: 'high',
    due_at: at(11, 0, 3),
  }, [['POST', '/assign', patientToken, { assigned_to_user_id: fullUserId }]]);

  await ensureHandover('ack', patientToken, {
    patient_id: patientId,
    to_user_id: fullUserId,
    summary: 'تحویل صبح: داروهای صبح داده شد، فشار ۱۲۵/۸۰، حال عمومی خوب است.',
    open_items: 'نتیجه آزمایش قند فردا پیگیری شود.',
  }, fullToken);

  await ensureHandover('pending', fullToken, {
    patient_id: patientId,
    to_user_id: viewUserId,
    summary: 'تحویل عصر: بیمار کمی بی‌قرار بود؛ دمای بدن ۳۷/۲. شام ساعت ۱۹ داده می‌شود.',
    open_items: 'فشار خون ساعت ۲۱ دوباره اندازه‌گیری شود.',
  }, null);

  saveState();
  console.log('\n=== CARE CIRCLE DEMO READY ===');
  for (const [key, spec] of Object.entries(PEOPLE)) {
    console.log(`${spec.label}\n  phone: ${spec.phone}  email: ${spec.email}`);
  }
  console.log(`password (API login): ${PASSWORD}`);
  console.log(`pending invite code for رضا احمدی: ${pending.code}`);
  console.log('App login: phone + OTP (code prints in the backend console;');
  console.log('backend .env needs AUTH_OTP_CONSOLE=true).');
}

main()
  .catch((err) => {
    console.error(err.message ?? err);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
