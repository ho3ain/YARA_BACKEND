import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * B8 — caregiver avatar columns (additive, backward-compatible).
 *
 * Mirrors the patient avatar model (P6 §9) onto user_profiles.caregivers:
 *   - avatar_color: strict #RRGGBB string the design system curated set
 *     produced; nullable, null = "no avatar" (render initials).
 *   - avatar_icon: curated lucide icon id (allowlist enforced at the DTO);
 *     nullable for the same reason.
 *
 * No existing value is rewritten or dropped: profile_picture_url stays
 * exactly as it is (legacy field, still honored by readers).
 */
export class CaregiverAvatarColumns1797200000000 implements MigrationInterface {
  name = 'CaregiverAvatarColumns1797200000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "user_profiles"."caregivers"
        ADD COLUMN IF NOT EXISTS "avatar_color" character varying(7)
    `);
    await queryRunner.query(`
      ALTER TABLE "user_profiles"."caregivers"
        ADD COLUMN IF NOT EXISTS "avatar_icon" character varying(100)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "user_profiles"."caregivers"
        DROP COLUMN IF EXISTS "avatar_icon"
    `);
    await queryRunner.query(`
      ALTER TABLE "user_profiles"."caregivers"
        DROP COLUMN IF EXISTS "avatar_color"
    `);
  }
}
