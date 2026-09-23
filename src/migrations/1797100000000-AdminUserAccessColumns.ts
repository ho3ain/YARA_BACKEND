import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Admin user & access management — additive columns only.
 *
 *   - first_name / last_name: staff identity. admin/support have no profile
 *     row, so the name cannot live only on user_profiles.*. Nullable so
 *     existing accounts stay valid; new staff creates require both.
 *   - failed_login_count: incremented only on a real failed password check.
 *     Default 0 is the migration's own starting value, not a guessed history.
 *   - password_changed_at: set when a password digest is replaced. The access
 *     strategy compares it to the token `iat` so a changed password cuts off
 *     tokens issued before the change. Null means no change has been recorded.
 *
 * No password hash is rewritten. No row is deleted.
 */
export class AdminUserAccessColumns1797100000000 implements MigrationInterface {
  name = 'AdminUserAccessColumns1797100000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "auth"."users"
        ADD COLUMN IF NOT EXISTS "first_name" character varying(100)
    `);
    await queryRunner.query(`
      ALTER TABLE "auth"."users"
        ADD COLUMN IF NOT EXISTS "last_name" character varying(100)
    `);
    await queryRunner.query(`
      ALTER TABLE "auth"."users"
        ADD COLUMN IF NOT EXISTS "failed_login_count" integer NOT NULL DEFAULT 0
    `);
    await queryRunner.query(`
      ALTER TABLE "auth"."users"
        ADD COLUMN IF NOT EXISTS "password_changed_at" TIMESTAMP WITH TIME ZONE
    `);
    await queryRunner.query(`
      ALTER TABLE "auth"."users"
        DROP CONSTRAINT IF EXISTS "CHK_users_failed_login_count_nonneg"
    `);
    await queryRunner.query(`
      ALTER TABLE "auth"."users"
        ADD CONSTRAINT "CHK_users_failed_login_count_nonneg"
        CHECK ("failed_login_count" >= 0)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "auth"."users"
        DROP CONSTRAINT IF EXISTS "CHK_users_failed_login_count_nonneg"
    `);
    await queryRunner.query(`
      ALTER TABLE "auth"."users" DROP COLUMN IF EXISTS "password_changed_at"
    `);
    await queryRunner.query(`
      ALTER TABLE "auth"."users" DROP COLUMN IF EXISTS "failed_login_count"
    `);
    await queryRunner.query(`
      ALTER TABLE "auth"."users" DROP COLUMN IF EXISTS "last_name"
    `);
    await queryRunner.query(`
      ALTER TABLE "auth"."users" DROP COLUMN IF EXISTS "first_name"
    `);
  }
}
