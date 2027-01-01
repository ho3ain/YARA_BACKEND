import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  DOCTOR_BOOKING_SEED,
  assertSeedEnvironmentAllowed,
  bookingDoctorSeedEntries,
  buildSlotTimes,
  doctorSeedIds,
} from './seed-doctor-booking-slots.mjs';

test('doctor booking seed has deterministic identities and manual-test credentials', () => {
  assert.match(DOCTOR_BOOKING_SEED.doctor.user_id, /^[0-9a-f-]{36}$/);
  assert.equal(DOCTOR_BOOKING_SEED.doctor.email, 'dr.booking@yara.health');
  assert.equal(DOCTOR_BOOKING_SEED.service.key, 'in_person_visit');
  assert.equal(DOCTOR_BOOKING_SEED.service.domain, 'medical_services');
  assert.ok(DOCTOR_BOOKING_SEED.service.amount_minor > 0);
  assert.ok(DOCTOR_BOOKING_SEED.service.hold_ttl_minutes > 0);
});

test('generated slots are strictly in the future and non-overlapping', () => {
  const now = new Date('2026-12-30T08:00:00.000Z');
  const slots = buildSlotTimes(now);
  assert.ok(slots.length > 0);
  for (const slot of slots) {
    assert.ok(slot.starts_at.getTime() > now.getTime());
    assert.ok(slot.ends_at.getTime() > slot.starts_at.getTime());
  }
  for (let i = 1; i < slots.length; i += 1) {
    assert.ok(slots[i].starts_at.getTime() >= slots[i - 1].ends_at.getTime());
  }
});

test('seed approves every trust, catalog and availability row booking reads require', () => {
  const sql = readFileSync(new URL('./seed-doctor-booking-slots.mjs', import.meta.url), 'utf8');
  for (const table of [
    'auth.users',
    'user_profiles.doctors',
    'user_profiles.patients',
    'user_profiles.provider_governance_policies',
    'user_profiles.provider_catalog',
    'user_profiles.provider_applications',
    'user_profiles.provider_submissions',
    'user_profiles.provider_claims',
    'service_case.service_types',
    'service_case.pricing_configs',
    'booking.service_scheduling_policies',
    'user_profiles.provider_service_requirements',
    'user_profiles.provider_service_authorizations',
    'care_matching.provider_operational_profiles',
    'booking.provider_locations',
    'care_matching.provider_availability_windows',
    'care_matching.provider_availability_slots',
  ]) {
    assert.ok(sql.includes(table), `missing ${table}`);
  }
  assert.ok(sql.includes("approval_status = 'product_approved'"));
  assert.ok(sql.includes("consultation_mode = 'in_person'"));
  assert.ok(sql.includes("status = 'AVAILABLE'"));
  // DB trust-boundary triggers require the submitted -> verified claim workflow
  // and an approver identity in app.user_id with super_admin permissions.
  assert.ok(sql.includes("set_config($1, $2, true)"));
  assert.ok(sql.includes("'super_admin'"));
  assert.ok(sql.includes("'submitted', 'self_declared'"));
  assert.ok(sql.includes("version = version + 1"));
  // CLAIM_EVIDENCE_IMMUTABLE: document_ids must be supplied on INSERT and never
  // mutated by the verification UPDATE.
  assert.ok(sql.includes("'submitted', 'self_declared', 0,"));
  assert.ok(sql.includes('ARRAY[$8]::uuid[]'));
  assert.ok(!/SET[\s\S]*?document_ids\s*=/.test(sql), 'claims UPDATE must not alter immutable document_ids');
  assert.ok(sql.includes('CLAIM_EVIDENCE_IMMUTABLE'));
  // Rich public doctor profiles for directory + doctor profile screen testing.
  assert.ok(sql.includes('user_profiles.public_professionals'));
  assert.ok(sql.includes("published_role = 'doctor'"));
  assert.ok(sql.includes('experience = $9::jsonb'));
  assert.ok(sql.includes('education = $10::jsonb'));
  assert.ok(sql.includes('awards = $11::jsonb'));
  assert.ok(DOCTOR_BOOKING_SEED.publicProfiles.length >= 5);
  for (const doc of DOCTOR_BOOKING_SEED.publicProfiles) {
    assert.ok(doc.headline && doc.about && doc.practice_address);
    assert.ok(doc.specialties.length > 0 && doc.experience.length > 0);
    assert.ok(doc.skills.length > 0 && doc.languages.length > 0 && doc.education.length > 0);
    assert.ok(doc.awards.length > 0, `expected award test data for ${doc.email}`);
  }
  // Every doctor that already exists in YARA (community seed) is covered,
  // including dr.sadeghi (...102), and existing doctor rows are normalized
  // to APPROVED so their public profiles stay visible.
  assert.ok(DOCTOR_BOOKING_SEED.publicProfiles.some((doc) => doc.user_id.endsWith('102')));
  assert.ok(sql.includes("verification_status = 'APPROVED'"));
  // Reruns must not trip REFERENCE_VERSION_REQUIRED: catalog/requirement
  // updates bump the version only when a field actually changes.
  assert.ok(sql.includes('version = version + 1'));
  // No ON CONFLICT clause: every upsert uses explicit SELECT + INSERT/UPDATE so
  // missing/partial unique indexes cannot raise 42P10 on the user's database.
  assert.ok(!/ON\s+CONFLICT/i.test(sql), 'seed must not rely on ON CONFLICT targets');
});

// --- TASK-BE-002 / FEAT-003 D-7 coverage -----------------------------------

test('seed covers exactly the D-7 doctors, each once, with fixed identities', () => {
  const doctors = bookingDoctorSeedEntries();
  assert.deepEqual(
    doctors.map((doc) => [doc.user_id, doc.email]),
    [
      ['70000000-0000-0000-0000-000000000701', 'dr.booking@yara.health'],
      ['20000000-0000-0000-0000-000000000101', 'dr.bagheri@yara.health'],
      // Sadeghi stays role doctor per D-7 (specialty is clinical pharmacy).
      ['20000000-0000-0000-0000-000000000102', 'dr.sadeghi@yara.health'],
      ['20000000-0000-0000-0000-000000000103', 'dr.rostami@yara.health'],
      ['20000000-0000-0000-0000-000000000104', 'dr.farhadi@yara.health'],
      ['20000000-0000-0000-0000-000000000001', 'dr.rezaei@yara.care'],
      ['20000000-0000-0000-0000-000000000002', 'dr.tehrani@yara.care'],
    ],
  );
  // No person beyond D-7, and public profiles cover the same doctors.
  assert.equal(new Set(doctors.map((doc) => doc.user_id)).size, doctors.length);
  assert.deepEqual(
    DOCTOR_BOOKING_SEED.publicProfiles.map((doc) => doc.user_id).sort(),
    doctors.map((doc) => doc.user_id).sort(),
  );
});

test('seed covers both D-7 Sharifi pharmacist accounts as separate people', () => {
  assert.deepEqual(
    DOCTOR_BOOKING_SEED.pharmacists.map((pharmacist) => [
      pharmacist.user_id,
      pharmacist.email,
    ]),
    [
      ['30000000-0000-0000-0000-000000000105', 'pharm.sharifi@yara.health'],
      ['30000000-0000-0000-0000-000000000001', 'pharmacist@yara.care'],
    ],
  );
  const sql = readFileSync(new URL('./seed-doctor-booking-slots.mjs', import.meta.url), 'utf8');
  assert.ok(sql.includes('user_profiles.pharmacists'));
  assert.ok(sql.includes("upsertUser(client, pharmacist, 'pharmacist')"));
});

test('per-doctor deterministic ids are stable, legacy-compatible and unique', () => {
  // Index 0 keeps the original seed doctor's ids exactly.
  const legacy = doctorSeedIds(0);
  assert.equal(legacy.application_id, '90000000-0000-0000-0000-000000000901');
  assert.equal(legacy.submission_id, '90000000-0000-0000-0000-000000000902');
  assert.equal(legacy.authorization_id, 'f1000000-0000-0000-0000-000000000f01');
  assert.equal(legacy.location_id, DOCTOR_BOOKING_SEED.location_id);
  assert.equal(legacy.window_ids[0], 'e2000000-0000-0000-0000-000000000e02');

  const seen = new Set();
  const claimSuffixes = new Set();
  for (const doc of bookingDoctorSeedEntries()) {
    const ids = doc.seedIds;
    const all = [
      ids.application_id,
      ids.submission_id,
      ids.authorization_id,
      ids.location_id,
      ...ids.evidence_document_ids,
      ...ids.window_ids,
    ];
    for (const id of all) {
      assert.match(id, /^[0-9a-f-]{36}$/);
      assert.ok(!seen.has(id), `duplicate deterministic id ${id}`);
      seen.add(id);
    }
    // Claim candidate ids (base + generation*10 for 4 generations, both
    // dimensions) must never collide across doctors.
    for (const base of Object.values(ids.claim_base_suffixes)) {
      for (let generation = 0; generation < 4; generation += 1) {
        const suffix = base + generation * 10;
        assert.ok(!claimSuffixes.has(suffix), `claim suffix collision ${suffix}`);
        claimSuffixes.add(suffix);
      }
    }
    assert.ok(doc.practice_address && doc.location_title);
  }
});

test('seed refuses to run in production but allows local/staging envs', () => {
  assert.throws(
    () => assertSeedEnvironmentAllowed({ NODE_ENV: 'production' }),
    /production/,
  );
  for (const env of [{ NODE_ENV: 'test' }, { NODE_ENV: 'development' }, {}]) {
    assert.doesNotThrow(() => assertSeedEnvironmentAllowed(env));
  }
  const sql = readFileSync(new URL('./seed-doctor-booking-slots.mjs', import.meta.url), 'utf8');
  assert.ok(sql.includes("env.NODE_ENV === 'production'"));
});
