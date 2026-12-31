/**
 * YARA — Manual-testing DB seed for doctor appointment booking.
 *
 * Creates a fully authorized, product-approved doctor plus real future booking
 * slots in PostgreSQL so a reviewer can manually simulate:
 *   GET  /booking/providers/:providerUserId/services
 *   GET  /booking/providers/:providerUserId/availability?service_type_key=in_person_visit
 *   POST /booking/holds
 *
 * Everything is deterministic (fixed UUIDs) and idempotent. The seed follows
 * the provider trust workflow enforced by DB triggers (submitted → verified
 * claims, approval authority via `app.user_id`, version bumps) and is meant
 * ONLY for a local / staging manual-test database — it explicitly approves the
 * catalog and trust chain rows that migrations 2051/2052 intentionally leave
 * pending. Never run it on production.
 *
 * Usage:
 *   node qa/seed-doctor-booking-slots.mjs
 *   node qa/seed-doctor-booking-slots.mjs --cleanup --yes
 */

import 'dotenv/config';
import pg from 'pg';
import bcrypt from 'bcrypt';

const { Client } = pg;

export const DOCTOR_BOOKING_SEED = {
  password: 'Password123!',
  doctor: {
    user_id: '70000000-0000-0000-0000-000000000701',
    email: 'dr.booking@yara.health',
    phone: '+989127777701',
    first_name: 'علیرضا',
    last_name: 'عمرانی',
    license_number: 'MED-BOOK-701',
  },
  admin: {
    user_id: '70000000-0000-0000-0000-000000000703',
    email: 'admin.booking@yara.health',
    phone: '+989127777703',
  },
  patient: {
    user_id: '70000000-0000-0000-0000-000000000702',
    email: 'patient.booking@yara.health',
    phone: '+989127777702',
    first_name: 'سارا',
    last_name: 'رستمی',
  },
  service: {
    service_type_id: '80000000-0000-0000-0000-000000000801',
    domain: 'medical_services',
    key: 'in_person_visit',
    name_fa: 'ویزیت حضوری در مطب',
    amount_minor: 3500000,
    commission_bps: 1500,
    duration_minutes: 30,
    buffer_after_minutes: 10,
    hold_ttl_minutes: 15,
  },
  application_id: '90000000-0000-0000-0000-000000000901',
  submission_revision: 1,
  catalog_entry_ids: [
    'a1000000-0000-0000-0000-000000000a01',
    'a1000000-0000-0000-0000-000000000a02',
  ],
  evidence_document_ids: [
    'a2000000-0000-0000-0000-000000000a01',
    'a2000000-0000-0000-0000-000000000a02',
  ],
  location_id: 'b1000000-0000-0000-0000-000000000b01',
  slot_days_ahead: 7,
  slots_per_day: 4,
};

const DB_CONFIG = {
  host: process.env.DB_HOST || '127.0.0.1',
  port: Number(process.env.DB_PORT || 5432),
  user: process.env.DB_USERNAME || 'postgres',
  // Never hardcode a database password; set DB_PASSWORD in YARA_BACKEND/.env
  // or pass it in the shell environment.
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'salamat_application',
};

async function upsertUser(client, user, role) {
  const salt = 'yara-booking-seed-salt';
  const hash = await bcrypt.hash(DOCTOR_BOOKING_SEED.password + salt, 12);
  await client.query(
    `INSERT INTO auth.users (user_id, email, phone_number, password_hash, salt, role, status)
     VALUES ($1, $2, $3, $4, $5, $6, 'active')
     ON CONFLICT (user_id) DO UPDATE SET
       email = EXCLUDED.email,
       phone_number = EXCLUDED.phone_number,
       password_hash = EXCLUDED.password_hash,
       salt = EXCLUDED.salt,
       role = EXCLUDED.role,
       status = 'active'`,
    [user.user_id, user.email, user.phone, hash, salt, role],
  );
}

/** Future slot instants in Asia/Tehran (09:00, 10:00, 11:00, 12:00). */
export function buildSlotTimes(now = new Date(), config = DOCTOR_BOOKING_SEED) {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Tehran',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const today = formatter.format(now);
  const slots = [];
  for (let day = 0; day <= config.slot_days_ahead; day += 1) {
    const base = new Date(`${today}T00:00:00Z`);
    base.setUTCDate(base.getUTCDate() + day);
    const ymd = base.toISOString().slice(0, 10);
    // Asia/Tehran is UTC+3:30 year-round (no DST).
    for (let i = 0; i < config.slots_per_day; i += 1) {
      const hour = 9 + i;
      const localStart = `${ymd}T${String(hour).padStart(2, '0')}:00:00+03:30`;
      const localEnd = `${ymd}T${String(hour + 1).padStart(2, '0')}:00:00+03:30`;
      const startsAt = new Date(localStart);
      if (startsAt.getTime() <= now.getTime() + 30 * 60_000) continue;
      slots.push({
        starts_at: startsAt,
        ends_at: new Date(localEnd),
      });
    }
  }
  return slots;
}

export async function seedDoctorBookingSlots(clientInstance = null) {
  const client = clientInstance || new Client(DB_CONFIG);
  let shouldClose = false;
  if (!clientInstance) {
    await client.connect();
    shouldClose = true;
  }
  const cfg = DOCTOR_BOOKING_SEED;
  try {
    await client.query('BEGIN');

    // 1. Users: `super_admin` holds both provider.review.approve and
    // provider.authorization.manage required by the trust-boundary triggers.
    await upsertUser(client, cfg.admin, 'super_admin');
    await upsertUser(client, cfg.doctor, 'doctor');
    await upsertUser(client, cfg.patient, 'patient');

    // Act as the approver for every trigger that checks app.user_id.
    await client.query('SELECT set_config($1, $2, true)', ['app.user_id', cfg.admin.user_id]);

    await client.query(
      `INSERT INTO auth.role_permissions (role, permission_id)
       SELECT 'super_admin', permission_id FROM auth.permissions
       WHERE code IN ('provider.review.approve', 'provider.authorization.manage', 'provider.catalog.manage')
       ON CONFLICT DO NOTHING`,
    );

    await client.query(
      `INSERT INTO user_profiles.doctors (user_id, first_name, last_name, license_number, verification_status, verified_at, verified_by)
       VALUES ($1, $2, $3, $4, 'APPROVED', now(), $5)
       ON CONFLICT (user_id) DO UPDATE SET
         first_name = EXCLUDED.first_name,
         last_name = EXCLUDED.last_name,
         license_number = EXCLUDED.license_number,
         verification_status = 'APPROVED',
         verified_by = EXCLUDED.verified_by`,
      [
        cfg.doctor.user_id,
        cfg.doctor.first_name,
        cfg.doctor.last_name,
        cfg.doctor.license_number,
        cfg.admin.user_id,
      ],
    );

    // `UQ_patients_user_id` is a partial unique index, so conflict on the PK.
    const existingPatient = await client.query(
      'SELECT patient_id FROM user_profiles.patients WHERE user_id = $1',
      [cfg.patient.user_id],
    );
    if (!existingPatient.rows.length) {
      await client.query(
        `INSERT INTO user_profiles.patients (patient_id, user_id, first_name, last_name, is_self, status)
         VALUES ($1, $2, $3, $4, true, 'active')
         ON CONFLICT (patient_id) DO UPDATE SET
           user_id = EXCLUDED.user_id,
           first_name = EXCLUDED.first_name,
           last_name = EXCLUDED.last_name,
           status = 'active'`,
        [
          'c1000000-0000-0000-0000-000000000c01',
          cfg.patient.user_id,
          cfg.patient.first_name,
          cfg.patient.last_name,
        ],
      );
    }

    // 2. Approved governance policies (immutable: DO NOTHING on re-run).
    for (const key of ['review', 'expiry', 'location', 'public_profile']) {
      await client.query(
        `INSERT INTO user_profiles.provider_governance_policies
           (key, version, config, status, approved_by, approval_reference, approved_at)
         VALUES ($1, 1, '{}'::jsonb, 'approved', $2, $3, now())
         ON CONFLICT (key) WHERE status = 'approved' DO NOTHING`,
        [key, cfg.admin.user_id, `MANUAL_TEST_BOOKING_SEED_${key.toUpperCase()}`],
      );
    }

    // 3. Catalog entries.
    const catalog = [
      { id: cfg.catalog_entry_ids[0], key: 'manual_test_identity', label: 'احراز هویت پزشک' },
      { id: cfg.catalog_entry_ids[1], key: 'manual_test_license', label: 'پروانه پزشکی' },
    ];
    const resolvedCatalogIds = {};
    for (const entry of catalog) {
      const res = await client.query(
        `INSERT INTO user_profiles.provider_catalog
           (entry_id, kind, key, provider_type, label_fa, label_en, status, version, source_reference)
         VALUES ($1, 'qualification', $2, 'doctor', $3, $3, 'active', 1, 'MANUAL_TEST_BOOKING_SEED')
         ON CONFLICT (kind, key) DO UPDATE SET
           status = 'active',
           source_reference = EXCLUDED.source_reference
         RETURNING entry_id`,
        [entry.id, entry.key, entry.label],
      );
      resolvedCatalogIds[entry.key] = res.rows[0].entry_id;
    }
    const credentialCatalogId = resolvedCatalogIds['manual_test_license'];

    // 4. Product-approved service type, pricing config, scheduling policy and
    // provider service requirement — explicitly approved ONLY for manual tests
    // (see migration 2051). Must exist before authorizations are written.
    await client.query(
      `INSERT INTO service_case.service_types
         (service_type_id, domain, key, name_fa, version, active, effective_from,
          validation_status, schema_version, approval_status)
       VALUES ($1, $2, $3, $4, 1, true, now(), 'validated', 1, 'product_approved')
       ON CONFLICT (domain, key, version) DO UPDATE SET
         active = true,
         effective_from = COALESCE(service_case.service_types.effective_from, now()),
         validation_status = 'validated',
         approval_status = 'product_approved'`,
      [cfg.service.service_type_id, cfg.service.domain, cfg.service.key, cfg.service.name_fa],
    );
    const st = await client.query(
      `SELECT service_type_id FROM service_case.service_types WHERE domain = $1 AND key = $2 AND version = 1`,
      [cfg.service.domain, cfg.service.key],
    );
    const serviceTypeId = st.rows[0].service_type_id;

    await client.query(
      `INSERT INTO service_case.pricing_configs
         (service_type_id, version, amount_minor, currency, commission_bps,
          active, effective_from, validation_status, schema_version, approval_status)
       VALUES ($1, 1, $2, 'IRR', $3, true, now(), 'validated', 1, 'product_approved')
       ON CONFLICT (service_type_id, version) DO UPDATE SET
         amount_minor = EXCLUDED.amount_minor,
         active = true,
         effective_from = COALESCE(service_case.pricing_configs.effective_from, now()),
         validation_status = 'validated',
         approval_status = 'product_approved'`,
      [serviceTypeId, cfg.service.amount_minor, cfg.service.commission_bps],
    );

    await client.query(
      `INSERT INTO booking.service_scheduling_policies
         (policy_id, service_type_id, version, duration_minutes, buffer_before_minutes,
          buffer_after_minutes, capacity, hold_ttl_minutes, payment_timing,
          active, effective_from, validation_status, approval_status, created_by, approved_by)
       VALUES ('d1000000-0000-0000-0000-000000000d01', $1, 1, $2, 0, $3, 1, $4,
               'prepayment', true, now(), 'validated', 'product_approved', $5, $5)
       ON CONFLICT (service_type_id, version) DO UPDATE SET
         duration_minutes = EXCLUDED.duration_minutes,
         buffer_after_minutes = EXCLUDED.buffer_after_minutes,
         hold_ttl_minutes = EXCLUDED.hold_ttl_minutes,
         active = true,
         validation_status = 'validated',
         approval_status = 'product_approved'`,
      [
        serviceTypeId,
        cfg.service.duration_minutes,
        cfg.service.buffer_after_minutes,
        cfg.service.hold_ttl_minutes,
        cfg.admin.user_id,
      ],
    );

    await client.query(
      `INSERT INTO user_profiles.provider_service_requirements
         (requirement_id, service_type_id, provider_type, description, required_entry_ids,
          consultation_mode, duration_minutes, source_reference, status, version)
       VALUES ('e1000000-0000-0000-0000-000000000e01', $1, 'doctor',
               'ویزیت حضوری در مطب (تست دستی)', ARRAY[$2]::uuid[],
               'in_person', $3, 'MANUAL_TEST_BOOKING_SEED', 'active', 1)
       ON CONFLICT (service_type_id) DO UPDATE SET
         provider_type = 'doctor',
         consultation_mode = 'in_person',
         required_entry_ids = EXCLUDED.required_entry_ids,
         status = 'active'`,
      [serviceTypeId, credentialCatalogId, cfg.service.duration_minutes],
    );

    // 5. Application + submission + claims following the insert/update guardrails.
    const application = await client.query(
      `INSERT INTO user_profiles.provider_applications
         (application_id, user_id, provider_type, state, version, revision, approved_revision,
          eligibility_status, draft_encrypted, license_fingerprint)
       VALUES ($1, $2, 'doctor', 'APPROVED', 1, $3, $3, 'active', 'manual-test-seed-draft', $4)
       ON CONFLICT (user_id) DO UPDATE SET
         version = user_profiles.provider_applications.version + 1,
         state = 'APPROVED',
         revision = EXCLUDED.revision,
         approved_revision = EXCLUDED.approved_revision,
         eligibility_status = 'active'
       RETURNING application_id`,
      [cfg.application_id, cfg.doctor.user_id, cfg.submission_revision, cfg.doctor.license_number],
    );
    const applicationId = application.rows[0].application_id;

    await client.query(
      `INSERT INTO user_profiles.provider_submissions
         (submission_id, application_id, user_id, revision, payload_encrypted, fingerprint)
       VALUES ('90000000-0000-0000-0000-000000000902', $1, $2, $3, 'manual-test-seed-submission', 'manual-test-seed-fingerprint')
       ON CONFLICT (application_id, revision) DO NOTHING`,
      [applicationId, cfg.doctor.user_id, cfg.submission_revision],
    );

    const claims = [
      {
        id: '90000000-0000-0000-0000-000000000911',
        dimension: 'identity',
        catalog: null,
        document_id: cfg.evidence_document_ids[0],
      },
      {
        id: '90000000-0000-0000-0000-000000000912',
        dimension: 'credential',
        catalog: credentialCatalogId,
        document_id: cfg.evidence_document_ids[1],
      },
    ];
    for (const claim of claims) {
      // provider_claim_insert_boundary: every claim starts as submitted evidence.
      await client.query(
        `INSERT INTO user_profiles.provider_claims
           (claim_id, user_id, application_id, revision, dimension, catalog_entry_id, catalog_version,
            value_encrypted, status, provenance, version)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'manual-test-seed-claim', 'submitted', 'self_declared', 0)
         ON CONFLICT (claim_id) DO NOTHING`,
        [
          claim.id,
          cfg.doctor.user_id,
          applicationId,
          cfg.submission_revision,
          claim.dimension,
          claim.catalog,
          claim.catalog ? 1 : null,
        ],
      );
      // provider_claim_boundary: human review by app.user_id, version + 1, private evidence.
      await client.query(
        `UPDATE user_profiles.provider_claims
            SET status = 'verified',
                provenance = 'human_reviewed',
                reviewed_by = $2,
                valid_from = now() - interval '1 day',
                expires_at = now() + interval '10 years',
                document_ids = ARRAY[$3]::uuid[],
                version = version + 1
          WHERE claim_id = $1 AND status <> 'verified'`,
        [claim.id, cfg.admin.user_id, claim.document_id],
      );
    }

    // 6. Service authorization (triggers verify provider_is_eligible + linked claims).
    await client.query(
      `INSERT INTO user_profiles.provider_service_authorizations
         (authorization_id, user_id, application_id, service_type_id, requirement_version,
          claim_ids, status, expires_at, approved_by, reason, version)
       VALUES ('f1000000-0000-0000-0000-000000000f01', $1, $2, $3, 1,
               ARRAY['90000000-0000-0000-0000-000000000911','90000000-0000-0000-0000-000000000912']::uuid[],
               'authorized', now() + interval '2 years', $4,
               'Manual test doctor booking authorization', 1)
       ON CONFLICT (user_id, service_type_id) DO UPDATE SET
         version = user_profiles.provider_service_authorizations.version + 1,
         requirement_version = 1,
         claim_ids = EXCLUDED.claim_ids,
         status = 'authorized',
         expires_at = EXCLUDED.expires_at`,
      [cfg.doctor.user_id, applicationId, serviceTypeId, cfg.admin.user_id],
    );

    await client.query(
      `INSERT INTO care_matching.provider_operational_profiles
         (user_id, provider_type, accepting_requests, allowed_modalities, timezone)
       VALUES ($1, 'doctor', true, '["in_person","video_consultation","text_consultation"]'::jsonb, 'Asia/Tehran')
       ON CONFLICT (user_id) DO UPDATE SET
         accepting_requests = true,
         allowed_modalities = EXCLUDED.allowed_modalities,
         timezone = 'Asia/Tehran'`,
      [cfg.doctor.user_id],
    );

    await client.query(
      `INSERT INTO booking.provider_locations
         (location_id, provider_user_id, title, address, city, phone, timezone, active)
       VALUES ($1, $2, 'مطب دکتر عمرانی', 'تهران، خیابان ولیعصر، پلاک ۱۲۳۴', 'تهران', '02112345678', 'Asia/Tehran', true)
       ON CONFLICT (location_id) DO UPDATE SET
         provider_user_id = EXCLUDED.provider_user_id,
         title = EXCLUDED.title,
         address = EXCLUDED.address,
         active = true`,
      [cfg.location_id, cfg.doctor.user_id],
    );

    await client.query(
      `INSERT INTO care_matching.provider_availability_windows
         (window_id, provider_user_id, weekday, start_minute, end_minute, modality, active, location_id)
       VALUES ('e2000000-0000-0000-0000-000000000e02', $1, 0, 540, 780, 'in_person', true, $2),
              ('e2000000-0000-0000-0000-000000000e03', $1, 1, 540, 780, 'in_person', true, $2),
              ('e2000000-0000-0000-0000-000000000e04', $1, 2, 540, 780, 'in_person', true, $2),
              ('e2000000-0000-0000-0000-000000000e05', $1, 3, 540, 780, 'in_person', true, $2),
              ('e2000000-0000-0000-0000-000000000e06', $1, 4, 540, 780, 'in_person', true, $2),
              ('e2000000-0000-0000-0000-000000000e07', $1, 5, 540, 780, 'in_person', true, $2)
       ON CONFLICT (window_id) DO UPDATE SET active = true, location_id = EXCLUDED.location_id`,
      [cfg.doctor.user_id, cfg.location_id],
    );

    // 7. Future available slots — the actual rows the user picks when booking.
    const slots = buildSlotTimes();
    let inserted = 0;
    for (const slot of slots) {
      const res = await client.query(
        `INSERT INTO care_matching.provider_availability_slots
           (provider_user_id, service_type_key, location_id, modality, starts_at, ends_at,
            status, capacity_total, capacity_reserved)
         VALUES ($1, $2, $3, 'in_person', $4, $5, 'AVAILABLE', 1, 0)
         ON CONFLICT (provider_user_id, starts_at, ends_at) DO UPDATE SET
           service_type_key = EXCLUDED.service_type_key,
           location_id = EXCLUDED.location_id,
           modality = EXCLUDED.modality,
           status = 'AVAILABLE',
           capacity_total = 1,
           capacity_reserved = 0
         WHERE care_matching.provider_availability_slots.status IN ('AVAILABLE', 'EXPIRED')`,
        [cfg.doctor.user_id, cfg.service.key, cfg.location_id, slot.starts_at, slot.ends_at],
      );
      inserted += res.rowCount ?? 0;
    }

    await client.query('COMMIT');
    return {
      success: true,
      doctorUserId: cfg.doctor.user_id,
      patientUserId: cfg.patient.user_id,
      serviceTypeKey: cfg.service.key,
      slotsPrepared: slots.length,
      slotsInsertedOrReset: inserted,
    };
  } catch (error) {
    await client.query('ROLLBACK');
    if (!clientInstance) throw error;
    return { success: false, error: error.message };
  } finally {
    if (shouldClose) await client.end();
  }
}

export async function cleanupDoctorBookingSlots(clientInstance = null) {
  const client = clientInstance || new Client(DB_CONFIG);
  let shouldClose = false;
  if (!clientInstance) {
    await client.connect();
    shouldClose = true;
  }
  const cfg = DOCTOR_BOOKING_SEED;
  try {
    await client.query('BEGIN');
    await client.query('SELECT set_config($1, $2, true)', ['app.user_id', cfg.admin.user_id]);
    await client.query(
      `DELETE FROM care_matching.provider_availability_slots WHERE provider_user_id = $1`,
      [cfg.doctor.user_id],
    );
    await client.query(
      `DELETE FROM booking.provider_locations WHERE location_id = $1`,
      [cfg.location_id],
    );
    await client.query(
      `DELETE FROM care_matching.provider_operational_profiles WHERE user_id = $1`,
      [cfg.doctor.user_id],
    );
    await client.query(
      `DELETE FROM user_profiles.provider_service_authorizations WHERE user_id = $1 AND service_type_id = $2`,
      [cfg.doctor.user_id, cfg.service.service_type_id],
    );
    await client.query(
      `DELETE FROM user_profiles.provider_claims WHERE user_id = $1`,
      [cfg.doctor.user_id],
    );
    await client.query(
      `DELETE FROM user_profiles.provider_submissions WHERE user_id = $1`,
      [cfg.doctor.user_id],
    );
    await client.query(
      `DELETE FROM user_profiles.provider_applications WHERE user_id = $1`,
      [cfg.doctor.user_id],
    );
    await client.query(
      `DELETE FROM booking.service_scheduling_policies WHERE service_type_id = $1 AND created_by = $2`,
      [cfg.service.service_type_id, cfg.admin.user_id],
    );
    await client.query(
      `DELETE FROM auth.users WHERE user_id = ANY($1::uuid[])`,
      [[cfg.doctor.user_id, cfg.patient.user_id, cfg.admin.user_id]],
    );
    await client.query('COMMIT');
    return { success: true };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    if (shouldClose) await client.end();
  }
}

if (process.argv[1] && process.argv[1].endsWith('seed-doctor-booking-slots.mjs')) {
  if (process.argv.includes('--cleanup')) {
    if (!process.argv.includes('--yes')) {
      console.error('Use --cleanup --yes to confirm deleting the manual-test booking seed.');
      process.exit(1);
    }
    cleanupDoctorBookingSlots()
      .then(() => console.log('✅ Doctor booking seed removed.'))
      .catch((err) => {
        console.error('❌ Cleanup failed:', err.message);
        process.exit(1);
      });
  } else {
    seedDoctorBookingSlots()
      .then((res) => console.log('✅ Doctor booking seed ready:', res))
      .catch((err) => {
        console.error('❌ Seed failed (are migrations applied and PostgreSQL running?):', err.message);
        process.exit(1);
      });
  }
}
