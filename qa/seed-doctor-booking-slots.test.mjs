import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  DOCTOR_BOOKING_SEED,
  buildSlotTimes,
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
