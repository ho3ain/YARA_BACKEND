import { MigrationInterface, QueryRunner } from 'typeorm';

export class PublicProfessionalProfiles1799900002008 implements MigrationInterface {
  name = 'PublicProfessionalProfiles1799900002008';
  async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE user_profiles.public_professionals (
      profile_id uuid CONSTRAINT "PK_public_professionals" PRIMARY KEY DEFAULT uuid_generate_v4(),
      owner_user_id uuid NOT NULL CONSTRAINT "FK_public_professional_owner" REFERENCES auth.users(user_id) ON DELETE CASCADE,
      published boolean NOT NULL DEFAULT false, published_role varchar(20), revision integer NOT NULL DEFAULT 0,
      headline varchar(160) NOT NULL DEFAULT '', about text NOT NULL DEFAULT '',
      city varchar(100) NOT NULL DEFAULT '', practice_address varchar(500) NOT NULL DEFAULT '',
      specialties text[] NOT NULL DEFAULT '{}', skills text[] NOT NULL DEFAULT '{}', languages text[] NOT NULL DEFAULT '{}',
      experience jsonb NOT NULL DEFAULT '[]', education jsonb NOT NULL DEFAULT '[]', awards jsonb NOT NULL DEFAULT '[]',
      has_avatar boolean NOT NULL DEFAULT false, has_banner boolean NOT NULL DEFAULT false,
      created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),

      CONSTRAINT "CHK_public_professional_publish_role" CHECK(published_role IS NULL OR published_role IN ('doctor', 'pharmacist')),
      CONSTRAINT "CHK_public_professional_publish_consent" CHECK(NOT published OR published_role IS NOT NULL),
      CONSTRAINT "CHK_public_professional_revision" CHECK(revision >= 0),
      CONSTRAINT "CHK_public_professional_sections" CHECK(jsonb_typeof(experience) = 'array' AND jsonb_typeof(education) = 'array' AND jsonb_typeof(awards) = 'array')
    )`);
    await q.query(`CREATE TABLE user_profiles.professional_media (
      profile_id uuid NOT NULL CONSTRAINT "FK_professional_media_profile" REFERENCES user_profiles.public_professionals(profile_id) ON DELETE CASCADE,
      slot varchar(10) NOT NULL CONSTRAINT "CHK_professional_media_slot" CHECK(slot IN ('avatar', 'banner')), data bytea NOT NULL CONSTRAINT "CHK_professional_media_size" CHECK(octet_length(data) <= 1048576),
      CONSTRAINT "PK_professional_media" PRIMARY KEY(profile_id, slot)
    )`);
    await q.query(
      'CREATE UNIQUE INDEX "UQ_public_professional_owner" ON user_profiles.public_professionals(owner_user_id)',
    );
    await q.query(
      'CREATE INDEX "IX_public_professional_published" ON user_profiles.public_professionals(profile_id) WHERE published = true',
    );
    await q.query(
      'CREATE INDEX "IX_public_professional_specialties" ON user_profiles.public_professionals USING GIN(specialties)',
    );
    await q.query(
      `INSERT INTO auth.permissions(code, description) VALUES ('professional.profile.manage', 'Manage only the authenticated professional public presentation') ON CONFLICT(code) DO NOTHING`,
    );
    await q.query(
      `INSERT INTO auth.role_permissions(role, permission_id) SELECT roles.role, permission.permission_id FROM (VALUES ('doctor'), ('pharmacist')) roles(role) CROSS JOIN auth.permissions permission WHERE permission.code = 'professional.profile.manage' ON CONFLICT(role, permission_id) DO NOTHING`,
    );
    // Verification belongs to the identity that was checked. An approved account
    // must not retain its badge after substituting a different name or license.
    await q.query(`CREATE FUNCTION user_profiles.invalidate_doctor_identity_verification() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF OLD.first_name IS DISTINCT FROM NEW.first_name OR OLD.last_name IS DISTINCT FROM NEW.last_name OR OLD.license_number IS DISTINCT FROM NEW.license_number THEN
        NEW.verification_status := 'PENDING'; NEW.verified_at := NULL; NEW.verified_by := NULL; NEW.verified_note := NULL;
      END IF; RETURN NEW; END $$`);
    await q.query(
      `CREATE TRIGGER invalidate_doctor_identity_verification BEFORE UPDATE OF first_name, last_name, license_number ON user_profiles.doctors FOR EACH ROW EXECUTE FUNCTION user_profiles.invalidate_doctor_identity_verification()`,
    );
    await q.query(`CREATE FUNCTION user_profiles.invalidate_pharmacist_identity_verification() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF OLD.first_name IS DISTINCT FROM NEW.first_name OR OLD.last_name IS DISTINCT FROM NEW.last_name OR OLD.license_number IS DISTINCT FROM NEW.license_number THEN
        UPDATE pharmacist_services.provider_profiles SET verification_status = 'pending', verified_at = NULL, verified_by = NULL WHERE user_id = NEW.user_id;
      END IF; RETURN NEW; END $$`);
    await q.query(
      `CREATE TRIGGER invalidate_pharmacist_identity_verification BEFORE UPDATE OF first_name, last_name, license_number ON user_profiles.pharmacists FOR EACH ROW EXECUTE FUNCTION user_profiles.invalidate_pharmacist_identity_verification()`,
    );
  }
  async down(q: QueryRunner): Promise<void> {
    await q.query(
      'DROP TRIGGER invalidate_pharmacist_identity_verification ON user_profiles.pharmacists',
    );
    await q.query(
      'DROP FUNCTION user_profiles.invalidate_pharmacist_identity_verification()',
    );
    await q.query(
      'DROP TRIGGER invalidate_doctor_identity_verification ON user_profiles.doctors',
    );
    await q.query(
      'DROP FUNCTION user_profiles.invalidate_doctor_identity_verification()',
    );
    await q.query(
      `DELETE FROM auth.role_permissions WHERE permission_id IN (SELECT permission_id FROM auth.permissions WHERE code = 'professional.profile.manage')`,
    );
    await q.query(
      `DELETE FROM auth.permissions WHERE code = 'professional.profile.manage'`,
    );
    await q.query('DROP TABLE user_profiles.professional_media');
    await q.query('DROP TABLE user_profiles.public_professionals');
  }
}
