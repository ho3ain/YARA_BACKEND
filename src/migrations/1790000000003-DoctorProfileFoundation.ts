/**
 * OPS-013 — Doctor professional profile.
 *
 * The `doctor` role has existed in the enum (and in `@Roles` checks across
 * analytics controllers) with NO identity behind it: no table, no profile, no
 * endpoint. This migration adds `user_profiles.doctors`, structurally mirroring
 * `user_profiles.pharmacists` (identity doctor_id PK + UNIQUE user_id, names,
 * license with the same non-empty CHECK, picture) plus the verification fields
 * both professional kinds get in this step per the roadmap — `verified_at` and
 * `verified_by` on pharmacies as well. `verification_status` exists on doctors
 * from birth of the table (the roadmap indexes it); its vocabulary and the
 * approve/reject workflow belong to OPS-014 and are deliberately untouched
 * here (NULL = "never entered a verification workflow" — the honest state).
 *
 * No backfill: there are no doctor identities to migrate (that is the gap).
 */
import { MigrationInterface, QueryRunner } from 'typeorm';

export class DoctorProfileFoundation1790000000003 implements MigrationInterface {
  name = 'DoctorProfileFoundation1790000000003';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS user_profiles.doctors (
        doctor_id            uuid NOT NULL DEFAULT uuid_generate_v4(),
        user_id              uuid NOT NULL,
        first_name           varchar(100) NOT NULL,
        last_name            varchar(100) NOT NULL,
        license_number       varchar(100) NOT NULL,
        profile_picture_url  varchar(500),
        verification_status  varchar(30),
        verified_at          timestamptz,
        verified_by          uuid,
        created_at           timestamptz NOT NULL DEFAULT now(),
        updated_at           timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT PK_doctors PRIMARY KEY (doctor_id),
        CONSTRAINT UQ_doctors_user UNIQUE (user_id),
        CONSTRAINT CHK_doctor_license_nonempty CHECK (LENGTH(license_number) > 0),
        CONSTRAINT FK_doctors_user FOREIGN KEY (user_id) REFERENCES auth.users(user_id),
        CONSTRAINT FK_doctors_verified_by FOREIGN KEY (verified_by) REFERENCES auth.users(user_id)
      )
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS IX_doctors_license_number
        ON user_profiles.doctors (license_number)
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS IX_doctors_verification_status
        ON user_profiles.doctors (verification_status)
    `);

    // Pharmacies get their verification stamp columns in the same step
    // (roadmap: "برای doctor و pharmacy همزمان").
    await queryRunner.query(`
      ALTER TABLE pharmacy.pharmacies
        ADD COLUMN IF NOT EXISTS verified_at timestamptz
    `);
    await queryRunner.query(`
      ALTER TABLE pharmacy.pharmacies
        ADD COLUMN IF NOT EXISTS verified_by uuid
    `);
    await queryRunner.query(`
      ALTER TABLE pharmacy.pharmacies
        ADD CONSTRAINT FK_pharmacies_verified_by
          FOREIGN KEY (verified_by) REFERENCES auth.users(user_id)
    `);

    // Seed this step's permission (data migration — the reference grant).
    await queryRunner.query(`
      INSERT INTO auth.permissions (code, description)
      VALUES ('doctor.profile.manage',
              'Manage the doctor''s own professional profile (doctor/profile surface)')
      ON CONFLICT (code) DO NOTHING
    `);
    await queryRunner.query(`
      INSERT INTO auth.role_permissions (role, permission_id)
      SELECT 'doctor', permission_id FROM auth.permissions WHERE code = 'doctor.profile.manage'
      ON CONFLICT (role, permission_id) DO NOTHING
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DELETE FROM auth.role_permissions WHERE permission_id = (SELECT permission_id FROM auth.permissions WHERE code = 'doctor.profile.manage')`,
    );
    await queryRunner.query(
      `DELETE FROM auth.permissions WHERE code = 'doctor.profile.manage'`,
    );
    await queryRunner.query(
      `ALTER TABLE pharmacy.pharmacies DROP CONSTRAINT IF EXISTS FK_pharmacies_verified_by`,
    );
    await queryRunner.query(
      `ALTER TABLE pharmacy.pharmacies DROP COLUMN IF EXISTS verified_by`,
    );
    await queryRunner.query(
      `ALTER TABLE pharmacy.pharmacies DROP COLUMN IF EXISTS verified_at`,
    );
    await queryRunner.query(`DROP TABLE IF EXISTS user_profiles.doctors`);
  }
}
