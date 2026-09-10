/**
 * OPS-010 — Staff account provisioning foundation.
 *
 * Before this migration `auth.users.role` was a free varchar(50) with no
 * constraint and there was no way to express who invited a staff account or
 * whether that account must replace its initial password. This migration adds
 * exactly the three things the OPS-010 contract names:
 *
 *   1. a CHECK that pins `role` to the six `UserRole` values the code already
 *      knows (`admin`, `caregiver`, `doctor`, `patient`, `pharmacist`,
 *      `support`) — the database now refuses a role the runtime enum cannot
 *      represent, which is the fail-closed direction;
 *   2. `invited_by` — the admin who provisioned the account (self-FK, nullable
 *      because self-registered patients/caregivers have no inviter);
 *   3. `must_change_password` — set to true for every admin-provisioned
 *      account, because its initial password was chosen by someone else.
 *
 * Non-destructive: two additive columns and one constraint over values the
 * enum already enforces in code. No data is rewritten.
 */
import { MigrationInterface, QueryRunner } from 'typeorm';

export class StaffProvisioningFoundation1790000000000 implements MigrationInterface {
  name = 'StaffProvisioningFoundation1790000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "auth"."users"
        ADD CONSTRAINT "CHK_users_role_allowed"
        CHECK ("role" IN ('admin', 'caregiver', 'doctor', 'patient', 'pharmacist', 'support'))
    `);

    await queryRunner.query(`
      ALTER TABLE "auth"."users"
        ADD COLUMN IF NOT EXISTS "invited_by" uuid REFERENCES "auth"."users"("user_id")
    `);

    await queryRunner.query(`
      ALTER TABLE "auth"."users"
        ADD COLUMN IF NOT EXISTS "must_change_password" boolean NOT NULL DEFAULT false
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "auth"."users" DROP CONSTRAINT IF EXISTS "CHK_users_role_allowed"`,
    );
    await queryRunner.query(
      `ALTER TABLE "auth"."users" DROP COLUMN IF EXISTS "must_change_password"`,
    );
    await queryRunner.query(
      `ALTER TABLE "auth"."users" DROP COLUMN IF EXISTS "invited_by"`,
    );
  }
}
