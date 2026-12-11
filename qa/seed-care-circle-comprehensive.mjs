/**
 * YARA Care Circle — Comprehensive Database Seeder
 *
 * Seeds complete, realistic, Persian-localized accounts, profiles, connections,
 * versioned relationship consents, 6-digit invite codes, care tasks (all 5 clinical categories & lifecycle states),
 * care handovers, notification mutes, and clinical records with caregiver attribution.
 *
 * Execution:
 *   node qa/seed-care-circle-comprehensive.mjs
 *   npm run seed
 *   npm run seed:care-circle
 */

import 'dotenv/config';
import pg from 'pg';
import bcrypt from 'bcrypt';
import crypto from 'crypto';

const { Client } = pg;

const DB_CONFIG = {
  host: process.env.DB_HOST || '127.0.0.1',
  port: Number(process.env.DB_PORT || 5432),
  user: process.env.DB_USERNAME || 'postgres',
  password: process.env.DB_PASSWORD || '@Hossein2287040',
  database: process.env.DB_NAME || 'salamat_application',
};

const DEFAULT_PASSWORD = process.env.CARE_DEMO_PASSWORD || 'Password123!';
const POLICY_VERSION = 'v1.1';

// Deterministic UUIDs for reliable test execution across Mobile, Backend and Panel
const IDS = {
  // Patients
  patient1_user: '10000000-0000-0000-0000-000000000001',
  patient1_profile: '10000000-0000-0000-0000-000000000001',
  patient2_user: '10000000-0000-0000-0000-000000000002',
  patient2_profile: '10000000-0000-0000-0000-000000000002',

  // Caregivers
  caregiver1_user: '40000000-0000-0000-0000-000000000001',
  caregiver1_profile: '40000000-0000-0000-0000-000000000001',
  caregiver2_user: '40000000-0000-0000-0000-000000000002',
  caregiver2_profile: '40000000-0000-0000-0000-000000000002',
  caregiver3_user: '40000000-0000-0000-0000-000000000003',
  caregiver3_profile: '40000000-0000-0000-0000-000000000003',

  // Connections
  conn_p1_c1: '50000000-0000-0000-0000-000000000001', // Patient 1 <-> Caregiver 1 (Full)
  conn_p1_c2: '50000000-0000-0000-0000-000000000002', // Patient 1 <-> Caregiver 2 (View-only, expires in 30 days)
  conn_p2_c1: '50000000-0000-0000-0000-000000000003', // Patient 2 <-> Caregiver 1 (Multi-patient)

  // Requests
  req_active_code: '60000000-0000-0000-0000-000000000001', // Active code: 123456
  req_active_qr: '60000000-0000-0000-0000-000000000002',   // Active QR invite
  req_expired_code: '60000000-0000-0000-0000-000000000003', // Expired code: 654321

  // Consents
  consent_p1_c1: '70000000-0000-0000-0000-000000000001',
  consent_p1_c2: '70000000-0000-0000-0000-000000000002',
  consent_p2_c1: '70000000-0000-0000-0000-000000000003',

  // Tasks (Medication, Measurement, Activity, Symptom, Appointment)
  task_overdue: '80000000-0000-0000-0000-000000000001',
  task_today: '80000000-0000-0000-0000-000000000002',
  task_done: '80000000-0000-0000-0000-000000000003',
  task_confirm: '80000000-0000-0000-0000-000000000004',
  task_future: '80000000-0000-0000-0000-000000000005',

  // Handovers
  handover_ack: '90000000-0000-0000-0000-000000000001',
  handover_pending: '90000000-0000-0000-0000-000000000002',
};

function sha256(text) {
  return crypto.createHash('sha256').update(text).digest('hex');
}

async function main() {
  console.log('🔄 Connecting to PostgreSQL at', DB_CONFIG.host, DB_CONFIG.database);
  const client = new Client(DB_CONFIG);
  await client.connect();

  try {
    await client.query('BEGIN');

    // 0. Clean up previous test seed artifacts to ensure 100% idempotent runs
    const allUserIds = [
      IDS.patient1_user,
      IDS.patient2_user,
      IDS.caregiver1_user,
      IDS.caregiver2_user,
      IDS.caregiver3_user,
    ];
    const allProfileIds = [
      IDS.patient1_profile,
      IDS.patient2_profile,
      IDS.caregiver1_profile,
      IDS.caregiver2_profile,
      IDS.caregiver3_profile,
    ];
    const allConnIds = [IDS.conn_p1_c1, IDS.conn_p1_c2, IDS.conn_p2_c1];
    const allReqIds = [IDS.req_active_code, IDS.req_active_qr, IDS.req_expired_code];
    const allTaskIds = [
      IDS.task_overdue,
      IDS.task_today,
      IDS.task_done,
      IDS.task_confirm,
      IDS.task_future,
    ];
    const allHandoverIds = [IDS.handover_ack, IDS.handover_pending];

    await client.query(
      'DELETE FROM public.care_circle_notification_mutes WHERE connection_id = ANY($1)',
      [allConnIds],
    );
    await client.query(
      'DELETE FROM public.care_handovers WHERE id = ANY($1) OR patient_id = ANY($2)',
      [allHandoverIds, allProfileIds],
    );
    await client.query(
      'DELETE FROM public.care_tasks WHERE id = ANY($1) OR patient_id = ANY($2)',
      [allTaskIds, allProfileIds],
    );
    await client.query(
      'DELETE FROM user_profiles.relationship_consents WHERE relationship_id = ANY($1)',
      [allConnIds],
    );
    await client.query(
      'DELETE FROM public.connection_requests WHERE id = ANY($1) OR requester_account_id = ANY($2)',
      [allReqIds, allUserIds],
    );
    await client.query('DELETE FROM public.connections WHERE id = ANY($1)', [allConnIds]);
    await client.query(
      'DELETE FROM user_profiles.patient_caregivers WHERE patient_id = ANY($1) OR caregiver_id = ANY($1)',
      [allProfileIds],
    ).catch(() => undefined);

    console.log('📦 1. Seeding User Accounts (Patients & Caregivers)...');

    const users = [
      {
        id: IDS.patient1_user,
        email: 'patient@yara.care',
        phone: '+989121111111',
        role: 'patient',
        first_name: 'علی',
        last_name: 'رضایی',
        is_patient: true,
      },
      {
        id: IDS.patient2_user,
        email: 'patient2@yara.care',
        phone: '+989121111112',
        role: 'patient',
        first_name: 'سارا',
        last_name: 'محمدی',
        is_patient: true,
      },
      {
        id: IDS.caregiver1_user,
        email: 'caregiver1@yara.care',
        phone: '+989124444441',
        role: 'caregiver',
        first_name: 'امیرحسین',
        last_name: 'رضایی',
        relationship: 'son',
        is_caregiver: true,
      },
      {
        id: IDS.caregiver2_user,
        email: 'caregiver2@yara.care',
        phone: '+989124444442',
        role: 'caregiver',
        first_name: 'فاطمه',
        last_name: 'رضایی',
        relationship: 'daughter',
        is_caregiver: true,
      },
      {
        id: IDS.caregiver3_user,
        email: 'caregiver3@yara.care',
        phone: '+989124444443',
        role: 'caregiver',
        first_name: 'رضا',
        last_name: 'احمدی',
        relationship: 'neighbor',
        is_caregiver: true,
      },
    ];

    for (const u of users) {
      const salt = crypto.randomBytes(16).toString('hex');
      const hash = await bcrypt.hash(DEFAULT_PASSWORD + salt, 12);

      await client.query(
        `DELETE FROM auth.users WHERE (phone_number = $1 OR email = $2) AND user_id != $3`,
        [u.phone, u.email, u.id],
      );

      await client.query(
        `INSERT INTO auth.users (user_id, email, phone_number, password_hash, salt, role, status, onboarding_completed, must_change_password)
         VALUES ($1, $2, $3, $4, $5, $6, 'active', true, false)
         ON CONFLICT (user_id) DO UPDATE SET
           email = EXCLUDED.email,
           phone_number = EXCLUDED.phone_number,
           password_hash = EXCLUDED.password_hash,
           salt = EXCLUDED.salt,
           role = EXCLUDED.role,
           status = 'active',
           onboarding_completed = true,
           must_change_password = false`,
        [u.id, u.email, u.phone, hash, salt, u.role],
      );

      if (u.is_patient) {
        await client.query(
          `INSERT INTO user_profiles.patients (patient_id, user_id, first_name, last_name, is_self, status)
           VALUES ($1, $1, $2, $3, true, 'active')
           ON CONFLICT (patient_id) DO UPDATE SET first_name = EXCLUDED.first_name, last_name = EXCLUDED.last_name, status = 'active'`,
          [u.id, u.first_name, u.last_name],
        );
      }

      if (u.is_caregiver) {
        await client.query(
          `INSERT INTO user_profiles.caregivers (caregiver_id, user_id, first_name, last_name, relationship_to_patient, avatar_color, avatar_icon)
           VALUES ($1, $2, $3, $4, $5, '#0284C7', 'HeartHandshake')
           ON CONFLICT (user_id) DO UPDATE SET first_name = EXCLUDED.first_name, last_name = EXCLUDED.last_name, relationship_to_patient = EXCLUDED.relationship_to_patient`,
          [u.id, u.id, u.first_name, u.last_name, u.relationship],
        );
      }
    }

    console.log('🤝 2. Seeding Active Care Connections (Full & View-Only & Multi-Patient)...');

    const PERMS_FULL = [
      'view_profile',
      'view_medications',
      'log_medication_taken',
      'manage_medications',
      'view_vitals',
      'log_vitals',
      'view_symptoms',
      'log_symptoms',
      'view_care_tasks',
      'manage_care_tasks',
      'view_reports',
      'view_adherence',
      'receive_alerts',
    ];

    const PERMS_VIEW = [
      'view_profile',
      'view_medications',
      'view_vitals',
      'view_symptoms',
      'view_care_tasks',
      'view_reports',
      'receive_alerts',
    ];

    const PERMS_SUBSET = [
      'view_medications',
      'log_medication_taken',
      'view_vitals',
      'log_vitals',
      'view_care_tasks',
    ];

    const now = new Date();
    const in30Days = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);

    const connections = [
      {
        id: IDS.conn_p1_c1,
        requester_person_id: IDS.patient1_profile,
        acceptor_account_id: IDS.caregiver1_user,
        acceptor_person_id: IDS.caregiver1_profile,
        target_person_id: IDS.patient1_profile,
        connection_type: 'caregiver',
        relationship_type: 'family_member',
        permissions: PERMS_FULL.join(','),
        status: 'active',
        expires_at: null,
      },
      {
        id: IDS.conn_p1_c2,
        requester_person_id: IDS.patient1_profile,
        acceptor_account_id: IDS.caregiver2_user,
        acceptor_person_id: IDS.caregiver2_profile,
        target_person_id: IDS.patient1_profile,
        connection_type: 'caregiver',
        relationship_type: 'family_member',
        permissions: PERMS_VIEW.join(','),
        status: 'active',
        expires_at: in30Days,
      },
      {
        id: IDS.conn_p2_c1,
        requester_person_id: IDS.patient2_profile,
        acceptor_account_id: IDS.caregiver1_user,
        acceptor_person_id: IDS.caregiver1_profile,
        target_person_id: IDS.patient2_profile,
        connection_type: 'caregiver',
        relationship_type: 'care_assistant',
        permissions: PERMS_SUBSET.join(','),
        status: 'active',
        expires_at: null,
      },
    ];

    for (const c of connections) {
      await client.query(
        `INSERT INTO public.connections (
           id, requester_person_id, acceptor_account_id, acceptor_person_id,
           target_person_id, connection_type, relationship_type, permissions,
           status, expires_at, created_at, updated_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, now(), now())
         ON CONFLICT (id) DO UPDATE SET
           permissions = EXCLUDED.permissions,
           status = EXCLUDED.status,
           expires_at = EXCLUDED.expires_at,
           revoked_at = NULL,
           updated_at = now()`,
        [
          c.id,
          c.requester_person_id,
          c.acceptor_account_id,
          c.acceptor_person_id,
          c.target_person_id,
          c.connection_type,
          c.relationship_type,
          c.permissions,
          c.status,
          c.expires_at,
        ],
      );

      // Legacy projection table in user_profiles schema (if table exists)
      try {
        await client.query(
          `INSERT INTO user_profiles.patient_caregivers (
             patient_id, caregiver_id, permissions, created_at
           ) VALUES ($1, $2, $3, now())
           ON CONFLICT (patient_id, caregiver_id) DO UPDATE SET
             permissions = EXCLUDED.permissions,
             deleted_at = NULL`,
          [c.target_person_id, c.acceptor_person_id, c.permissions.split(',')],
        );
      } catch (err) {
        // Table optional in latest schema
      }
    }

    console.log('📜 3. Seeding Versioned Relationship Consents...');
    const consents = [
      {
        id: IDS.consent_p1_c1,
        relationship_id: IDS.conn_p1_c1,
        subject_user_id: IDS.patient1_user,
        actor_user_id: IDS.caregiver1_user,
        revision: 1,
        permission_snapshot: PERMS_FULL,
      },
      {
        id: IDS.consent_p1_c2,
        relationship_id: IDS.conn_p1_c2,
        subject_user_id: IDS.patient1_user,
        actor_user_id: IDS.caregiver2_user,
        revision: 1,
        permission_snapshot: PERMS_VIEW,
      },
      {
        id: IDS.consent_p2_c1,
        relationship_id: IDS.conn_p2_c1,
        subject_user_id: IDS.patient2_user,
        actor_user_id: IDS.caregiver1_user,
        revision: 1,
        permission_snapshot: PERMS_SUBSET,
      },
    ];

    for (const con of consents) {
      await client.query(
        `INSERT INTO user_profiles.relationship_consents (
           id, relationship_id, subject_user_id, actor_user_id,
           revision, policy_version, permission_snapshot, status,
           granted_at, granted_by, created_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'granted', now(), $3, now())
         ON CONFLICT (id) DO UPDATE SET
           permission_snapshot = EXCLUDED.permission_snapshot,
           status = 'granted',
           revoked_at = NULL,
           revoked_by = NULL,
           granted_at = now()`,
        [
          con.id,
          con.relationship_id,
          con.subject_user_id,
          con.actor_user_id,
          con.revision,
          POLICY_VERSION,
          con.permission_snapshot,
        ],
      );
    }

    console.log('🔢 4. Seeding 6-Digit Connection Codes & QR Invites...');
    const in24Hours = new Date(now.getTime() + 24 * 60 * 60 * 1000);
    const twoDaysAgo = new Date(now.getTime() - 48 * 60 * 60 * 1000);

    const requests = [
      {
        id: IDS.req_active_code,
        requester_account_id: IDS.patient1_user,
        requester_person_id: IDS.patient1_profile,
        connection_type: 'caregiver',
        target_type: 'patient',
        requested_permissions: PERMS_FULL.join(','),
        code: '123456',
        qr_ref: 'qr_test_ref_patient1_full',
        expires_at: in24Hours,
        status: 'pending',
      },
      {
        id: IDS.req_active_qr,
        requester_account_id: IDS.patient1_user,
        requester_person_id: IDS.patient1_profile,
        connection_type: 'caregiver',
        target_type: 'patient',
        requested_permissions: PERMS_VIEW.join(','),
        code: '789012',
        qr_ref: 'qr_test_ref_patient1_view',
        expires_at: in24Hours,
        status: 'pending',
      },
      {
        id: IDS.req_expired_code,
        requester_account_id: IDS.patient1_user,
        requester_person_id: IDS.patient1_profile,
        connection_type: 'caregiver',
        target_type: 'patient',
        requested_permissions: PERMS_VIEW.join(','),
        code: '654321',
        qr_ref: 'qr_test_ref_expired',
        expires_at: twoDaysAgo,
        status: 'expired',
      },
    ];

    for (const r of requests) {
      await client.query(
        `INSERT INTO public.connection_requests (
           id, requester_account_id, requester_person_id, connection_type, target_type,
           requested_permissions, code_hash, qr_ref_hash, expires_at, status, created_at, updated_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, now(), now())
         ON CONFLICT (id) DO UPDATE SET
           code_hash = EXCLUDED.code_hash,
           qr_ref_hash = EXCLUDED.qr_ref_hash,
           expires_at = EXCLUDED.expires_at,
           status = EXCLUDED.status,
           updated_at = now()`,
        [
          r.id,
          r.requester_account_id,
          r.requester_person_id,
          r.connection_type,
          r.target_type,
          r.requested_permissions,
          sha256(r.code),
          sha256(r.qr_ref),
          r.expires_at,
          r.status,
        ],
      );
    }

    console.log('📋 5. Seeding Care Tasks Across All Lifecycle States...');
    const overdueTime = new Date(now.getTime() - 4 * 60 * 60 * 1000);
    const todayTime = new Date(now.getTime() + 2 * 60 * 60 * 1000);
    const futureTime = new Date(now.getTime() + 3 * 24 * 60 * 60 * 1000);

    const tasks = [
      {
        id: IDS.task_overdue,
        patient_id: IDS.patient1_profile,
        created_by_user_id: IDS.patient1_user,
        assigned_to_user_id: IDS.caregiver1_user,
        title: 'اندازه‌گیری فشار خون صبحگاهی',
        description: 'فشار سیستول و دیاستول ثبت شود؛ اگر سیستول بالای ۱۴۰ بود به پزشک گزارش دهید.',
        task_type: 'measurement',
        status: 'pending',
        priority: 'high',
        due_at: overdueTime,
        patient_confirmation_required: false,
      },
      {
        id: IDS.task_today,
        patient_id: IDS.patient1_profile,
        created_by_user_id: IDS.caregiver1_user,
        assigned_to_user_id: IDS.caregiver1_user,
        title: 'پیاده‌روی سبک عصرگاهی',
        description: '۲۰ دقیقه پیاده‌روی آرام در پارک همراه با عصا.',
        task_type: 'activity',
        status: 'in_progress',
        priority: 'normal',
        due_at: todayTime,
        patient_confirmation_required: false,
      },
      {
        id: IDS.task_done,
        patient_id: IDS.patient1_profile,
        created_by_user_id: IDS.patient1_user,
        assigned_to_user_id: IDS.caregiver1_user,
        title: 'مصرف قرص کلسیم و ویتامین D',
        description: 'همراه با ناهار مصرف شود.',
        task_type: 'medication',
        status: 'completed',
        priority: 'normal',
        due_at: overdueTime,
        completed_at: now,
        completed_by_user_id: IDS.caregiver1_user,
        patient_confirmation_required: false,
      },
      {
        id: IDS.task_confirm,
        patient_id: IDS.patient1_profile,
        created_by_user_id: IDS.patient1_user,
        assigned_to_user_id: IDS.caregiver1_user,
        title: 'پایش علائم و تعویض پانسمان زخم پای دیابتی',
        description: 'شستشو با سرم استریل و بررسی علائم عفونت. نیاز به تایید نهایی توسط بیمار.',
        task_type: 'symptom',
        status: 'in_progress',
        priority: 'urgent',
        due_at: todayTime,
        patient_confirmation_required: true,
        patient_confirmation_status: 'requested',
      },
      {
        id: IDS.task_future,
        patient_id: IDS.patient1_profile,
        created_by_user_id: IDS.patient1_user,
        assigned_to_user_id: IDS.caregiver1_user,
        title: 'ویزیت دوره‌ای متخصص قلب و عروق',
        description: 'بیمارستان قلب شهید رجایی - نوار قلب و آزمایش‌های قبلی همراه باشد.',
        task_type: 'appointment',
        status: 'pending',
        priority: 'high',
        due_at: futureTime,
        patient_confirmation_required: false,
      },
    ];

    for (const t of tasks) {
      await client.query(
        `INSERT INTO public.care_tasks (
           id, patient_id, created_by_user_id, assigned_to_user_id, title, description,
           task_type, status, priority, due_at, completed_at, completed_by_user_id,
           patient_confirmation_required, patient_confirmation_status, created_at, updated_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, now(), now())
         ON CONFLICT (id) DO UPDATE SET
           task_type = EXCLUDED.task_type,
           title = EXCLUDED.title,
           description = EXCLUDED.description,
           status = EXCLUDED.status,
           priority = EXCLUDED.priority,
           due_at = EXCLUDED.due_at,
           completed_at = EXCLUDED.completed_at,
           completed_by_user_id = EXCLUDED.completed_by_user_id,
           patient_confirmation_required = EXCLUDED.patient_confirmation_required,
           patient_confirmation_status = EXCLUDED.patient_confirmation_status,
           updated_at = now()`,
        [
          t.id,
          t.patient_id,
          t.created_by_user_id,
          t.assigned_to_user_id,
          t.title,
          t.description,
          t.task_type,
          t.status,
          t.priority,
          t.due_at,
          t.completed_at || null,
          t.completed_by_user_id || null,
          t.patient_confirmation_required,
          t.patient_confirmation_status || 'none',
        ],
      );
    }

    console.log('🔄 6. Seeding Care Shift Handovers...');
    const handovers = [
      {
        id: IDS.handover_ack,
        patient_id: IDS.patient1_profile,
        from_user_id: IDS.patient1_user,
        to_user_id: IDS.caregiver1_user,
        summary: 'تحویل شیفت صبح: داروها در موعد مصرف شدند. فشار خون ۱۲۵/۸۰ و وضعیت عمومی پایدار است.',
        open_items: 'پیگیری نتیجه آزمایش قند خون از آزمایشگاه.',
        status: 'acknowledged',
        responded_at: now,
      },
      {
        id: IDS.handover_pending,
        patient_id: IDS.patient1_profile,
        from_user_id: IDS.caregiver1_user,
        to_user_id: IDS.caregiver2_user,
        summary: 'تحویل شیفت عصر: بیمار شام را میل کرد. دمای بدن ۳۶/۸. کمی احساس درد در مچ پا داشت.',
        open_items: 'اندازه‌گیری مجدد فشار خون ساعت ۲۲ قبل از خواب.',
        status: 'pending',
        responded_at: null,
      },
    ];

    for (const h of handovers) {
      await client.query(
        `INSERT INTO public.care_handovers (
           id, patient_id, from_user_id, to_user_id, summary, open_items, status, responded_at, created_at, updated_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now(), now())
         ON CONFLICT (id) DO UPDATE SET
           status = EXCLUDED.status,
           responded_at = EXCLUDED.responded_at,
           updated_at = now()`,
        [h.id, h.patient_id, h.from_user_id, h.to_user_id, h.summary, h.open_items, h.status, h.responded_at],
      );
    }

    console.log('🔔 7. Seeding Notification Mute State (Caregiver 2 Muted)...');
    await client.query(
      `INSERT INTO public.care_circle_notification_mutes (user_id, connection_id, muted, updated_at)
       VALUES ($1, $2, true, now())
       ON CONFLICT (user_id, connection_id) DO UPDATE SET muted = true, updated_at = now()`,
      [IDS.patient1_user, IDS.conn_p1_c2],
    );

    await client.query('COMMIT');

    console.log('\n======================================================');
    console.log('🎉 YARA CARE CIRCLE SEED COMPLETED SUCCESSFULLY!');
    console.log('======================================================');
    console.log('🔑 CREDENTIALS & TEST IDENTITIES:');
    console.log('------------------------------------------------------');
    console.log('1️⃣ بیمار ۱ (علی رضایی):');
    console.log('   📱 موبایل: +989121111111 | ✉️ ایمیل: patient@yara.care');
    console.log('   🔑 رمز عبور: Password123!');
    console.log('   👥 همراهان: امیرحسین (کامل)، فاطمه (فقط مشاهده)');
    console.log('   🔢 کد دعوت آماده تست: 123456');
    console.log('------------------------------------------------------');
    console.log('2️⃣ مراقب ۱ (امیرحسین رضایی - دسترسی کامل):');
    console.log('   📱 موبایل: +989124444441 | ✉️ ایمیل: caregiver1@yara.care');
    console.log('   🔑 رمز عبور: Password123!');
    console.log('   👥 بیماران تحت مراقبت: علی رضایی، سارا محمدی');
    console.log('------------------------------------------------------');
    console.log('3️⃣ مراقب ۲ (فاطمه رضایی - دسترسی فقط مشاهده):');
    console.log('   📱 موبایل: +989124444442 | ✉️ ایمیل: caregiver2@yara.care');
    console.log('   🔑 رمز عبور: Password123!');
    console.log('   👥 بیماران تحت مراقبت: علی رضایی (انقضا در ۳۰ روز)');
    console.log('------------------------------------------------------');
    console.log('4️⃣ مراقب ۳ (رضا احمدی - بدون اتصال / آماده تست کد):');
    console.log('   📱 موبایل: +989124444443 | ✉️ ایمیل: caregiver3@yara.care');
    console.log('   🔑 رمز عبور: Password123!');
    console.log('   💡 با این کاربر وارد شوید و کد 123456 را در اپ وارد کنید.');
    console.log('======================================================\n');
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('❌ Seed Failed:', err);
    process.exit(1);
  } finally {
    await client.end();
  }
}

main();
