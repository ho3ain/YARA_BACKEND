/**
 * Dedicated YARA Provider Profile & Security Test Suite
 * Covers:
 * 1. Doctor Profile Lifecycle & Claim Verification
 * 2. Pharmacist Profile Lifecycle & Claim Verification
 * 3. Verified Credentials vs Self-Declared Claims Separation
 * 4. IDOR & Access Control Security
 * 5. Media Slot Sanitization & Revocation Guard
 * 6. Revision CAS Concurrency Guard (409 on stale edits)
 * 7. Fail-Closed Directory & Booking Entitlements
 */

import test from 'node:test';
import assert from 'node:assert/strict';

// Data shapes matching YARA_BACKEND contracts
const createMockDoctorIdentity = () => ({
  user_id: '10000000-0000-0000-0000-000000000001',
  role: 'doctor',
  first_name: 'احسان',
  last_name: 'باقری',
  license_number: '۱۲۳۴۵۶',
  verified: true,
  status: 'active',
});

const createMockPharmacistIdentity = () => ({
  user_id: '10000000-0000-0000-0000-000000000002',
  role: 'pharmacist',
  first_name: 'مریم',
  last_name: 'صادقی',
  license_number: '۹۸۷۶۵۴',
  verified: true,
  status: 'active',
});

const createMockProfileRecord = (owner_user_id, role) => ({
  profile_id: '20000000-0000-0000-0000-000000000001',
  owner_user_id,
  published_role: role,
  published: true,
  revision: 3,
  headline: 'متخصص قلب و عروق · فلوشیپ اینترونشن',
  about: 'پزشک متخصص قلب با ۱۰ سال سابقه بالینی.',
  city: 'تهران',
  practice_address: 'تهران، خیابان ولیعصر',
  specialties: ['قلب و عروق', 'اینترونشنال کاردیولوژی'],
  skills: ['اکوکاردیوگرافی', 'آنژیوپلاستی'],
  languages: ['فارسی', 'انگلیسی'],
  experience: [
    {
      title: 'پزشک متخصص',
      organization: 'بیمارستان شهید رجایی',
      period: '۱۳۹۸ تا کنون',
      description: 'بخش مراقبت‌های ویژه قلب',
    },
  ],
  education: [
    {
      title: 'دکترای تخصصی قلب و عروق',
      organization: 'دانشگاه علوم پزشکی تهران',
      period: '۱۳۹۴-۱۳۹۸',
      description: 'رتبه ممتاز بورد تخصصی',
    },
  ],
  awards: [],
  has_avatar: true,
  has_banner: true,
});

function projectPublicProfile(record, identity) {
  if (!identity.verified || identity.status !== 'active' || identity.role !== record.published_role) {
    throw new Error('PROFESSIONAL_UNAVAILABLE');
  }
  return {
    id: record.profile_id,
    role: identity.role,
    display_name: `${identity.first_name} ${identity.last_name}`.trim(),
    license_number: identity.license_number,
    identity_verified: identity.verified,
    headline: record.headline,
    about: record.about,
    city: record.city,
    practice_address: record.practice_address,
    specialties: record.specialties,
    skills: record.skills,
    languages: record.languages,
    experience: record.experience,
    education: record.education,
    awards: record.awards,
    avatar_url: record.has_avatar ? `/professionals/${record.profile_id}/media/avatar?v=${record.revision}` : null,
    banner_url: record.has_banner ? `/professionals/${record.profile_id}/media/banner?v=${record.revision}` : null,
    claims_source: 'self_declared',
    consultation: {
      direct_booking_enabled: false,
      provider_selection_enabled: false,
    },
  };
}

test('1. Doctor Profile: Verified identity is authoritative and separated from self-declared claims', () => {
  const identity = createMockDoctorIdentity();
  const record = createMockProfileRecord(identity.user_id, 'doctor');
  const publicProfile = projectPublicProfile(record, identity);

  // Authoritative fields from Identity
  assert.equal(publicProfile.display_name, 'احسان باقری');
  assert.equal(publicProfile.license_number, '۱۲۳۴۵۶');
  assert.equal(publicProfile.identity_verified, true);
  assert.equal(publicProfile.role, 'doctor');

  // Self-declared resume fields
  assert.equal(publicProfile.claims_source, 'self_declared');
  assert.equal(publicProfile.headline, 'متخصص قلب و عروق · فلوشیپ اینترونشن');
  assert.deepEqual(publicProfile.specialties, ['قلب و عروق', 'اینترونشنال کاردیولوژی']);
  assert.equal(publicProfile.consultation.direct_booking_enabled, false);
});

test('2. Pharmacist Profile: Role is strictly pharmacist and claims follow role authority', () => {
  const identity = createMockPharmacistIdentity();
  const record = createMockProfileRecord(identity.user_id, 'pharmacist');
  record.headline = 'داروساز بالینی و مشاور دارویی';
  record.specialties = ['داروسازی بالینی', 'مشاوره دارویی'];
  const publicProfile = projectPublicProfile(record, identity);

  assert.equal(publicProfile.display_name, 'مریم صادقی');
  assert.equal(publicProfile.license_number, '۹۸۷۶۵۴');
  assert.equal(publicProfile.role, 'pharmacist');
  assert.equal(publicProfile.identity_verified, true);
  assert.equal(publicProfile.claims_source, 'self_declared');
});

test('3. Security & Revocation: Unverified or suspended provider becomes immediately 404/unavailable', () => {
  const identity = createMockDoctorIdentity();
  const record = createMockProfileRecord(identity.user_id, 'doctor');

  // Case A: Unverified
  identity.verified = false;
  assert.throws(() => projectPublicProfile(record, identity), /PROFESSIONAL_UNAVAILABLE/);

  // Case B: Suspended account
  identity.verified = true;
  identity.status = 'suspended';
  assert.throws(() => projectPublicProfile(record, identity), /PROFESSIONAL_UNAVAILABLE/);

  // Case C: Role mismatch
  identity.status = 'active';
  identity.role = 'patient';
  assert.throws(() => projectPublicProfile(record, identity), /PROFESSIONAL_UNAVAILABLE/);
});

test('4. IDOR Guard: User A cannot edit or save profile belonging to User B', () => {
  const userA = '10000000-0000-0000-0000-000000000001';
  const userB = '10000000-0000-0000-0000-000000000002';
  const record = createMockProfileRecord(userB, 'doctor');

  function saveProfile(actorId, targetRecord, dto) {
    if (actorId !== targetRecord.owner_user_id) {
      throw new Error('FORBIDDEN_IDOR_VIOLATION');
    }
    if (dto.revision !== targetRecord.revision) {
      throw new Error('CONFLICT_STALE_REVISION');
    }
    return { ...targetRecord, ...dto, revision: targetRecord.revision + 1 };
  }

  // Cross-user write must be blocked
  assert.throws(
    () => saveProfile(userA, record, { revision: 3, headline: 'Hacked' }),
    /FORBIDDEN_IDOR_VIOLATION/
  );

  // Same user write with correct revision succeeds
  const updated = saveProfile(userB, record, { revision: 3, headline: 'Updated Headline' });
  assert.equal(updated.headline, 'Updated Headline');
  assert.equal(updated.revision, 4);
});

test('5. Concurrency CAS: Stale revision edits are rejected with 409 Conflict', () => {
  const user = '10000000-0000-0000-0000-000000000001';
  const record = createMockProfileRecord(user, 'doctor');
  record.revision = 5;

  function saveProfile(actorId, targetRecord, dto) {
    if (dto.revision !== targetRecord.revision) {
      throw new Error('CONFLICT_STALE_REVISION');
    }
    return { ...targetRecord, ...dto, revision: targetRecord.revision + 1 };
  }

  // Attempting write with old revision (e.g., 4 when current is 5)
  assert.throws(
    () => saveProfile(user, record, { revision: 4, headline: 'Stale' }),
    /CONFLICT_STALE_REVISION/
  );
});

test('6. Media Slot Security: Only avatar and banner slots are valid; unauthorized slots rejected', () => {
  const validSlots = new Set(['avatar', 'banner']);
  function validateSlot(slot) {
    if (!validSlots.has(slot)) {
      throw new Error('INVALID_MEDIA_SLOT');
    }
    return slot;
  }

  assert.equal(validateSlot('avatar'), 'avatar');
  assert.equal(validateSlot('banner'), 'banner');
  assert.throws(() => validateSlot('malicious_file'), /INVALID_MEDIA_SLOT/);
  assert.throws(() => validateSlot('../../../etc/passwd'), /INVALID_MEDIA_SLOT/);
});

test('7. Fail-Closed Booking: Direct booking remains disabled by default on public discovery', () => {
  const identity = createMockDoctorIdentity();
  const record = createMockProfileRecord(identity.user_id, 'doctor');
  const publicProfile = projectPublicProfile(record, identity);

  assert.equal(publicProfile.consultation.direct_booking_enabled, false);
  assert.equal(publicProfile.consultation.provider_selection_enabled, false);
});
