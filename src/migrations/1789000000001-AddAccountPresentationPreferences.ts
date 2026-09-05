/**
 * SET-001: account-level presentation + scheduling preferences.
 *
 * Two groups, one migration, because both are pure additive columns with safe
 * defaults for existing rows:
 *
 *   auth.users                          — timezone / clock format / units /
 *                                         recorded-time policy / today-trends /
 *                                         country. `timezone` is nullable: NULL
 *                                         means "follow the device", which is
 *                                         the product default and must not be
 *                                         flattened into a hard-coded zone.
 *   notification.notification_preferences
 *                                       — the four broadcast categories, the
 *                                         privacy switch for reminder content,
 *                                         the presentation style, the sound id
 *                                         and the repeat interval.
 *
 * Every column has a DEFAULT (or is nullable) so the ALTERs are metadata-only
 * on a populated table and no existing row changes meaning:
 *   clock_format 'device', weight 'kg', height 'cm', recorded_time_policy
 *   'scheduled' (what adherence already computed), trends on, country 'IR',
 *   all four categories granted (they were implicitly on before), privacy off,
 *   style 'standard', sound 'default', repeat NULL.
 */
import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddAccountPresentationPreferences1789000000001
  implements MigrationInterface
{
  name = 'AddAccountPresentationPreferences1789000000001';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE auth.users
        ADD COLUMN IF NOT EXISTS timezone varchar(64),
        ADD COLUMN IF NOT EXISTS clock_format varchar(8) NOT NULL DEFAULT 'device',
        ADD COLUMN IF NOT EXISTS weight_unit varchar(8) NOT NULL DEFAULT 'kg',
        ADD COLUMN IF NOT EXISTS height_unit varchar(8) NOT NULL DEFAULT 'cm',
        ADD COLUMN IF NOT EXISTS recorded_time_policy varchar(16) NOT NULL DEFAULT 'scheduled',
        ADD COLUMN IF NOT EXISTS show_continuous_trends boolean NOT NULL DEFAULT true,
        ADD COLUMN IF NOT EXISTS country_code varchar(2) NOT NULL DEFAULT 'IR'
    `);

    await queryRunner.query(`
      ALTER TABLE notification.notification_preferences
        ADD COLUMN IF NOT EXISTS category_product_news boolean NOT NULL DEFAULT true,
        ADD COLUMN IF NOT EXISTS category_health_tips boolean NOT NULL DEFAULT true,
        ADD COLUMN IF NOT EXISTS category_rewards boolean NOT NULL DEFAULT true,
        ADD COLUMN IF NOT EXISTS category_offers boolean NOT NULL DEFAULT true,
        ADD COLUMN IF NOT EXISTS hide_medication_name boolean NOT NULL DEFAULT false,
        ADD COLUMN IF NOT EXISTS reminder_style varchar(16) NOT NULL DEFAULT 'standard',
        ADD COLUMN IF NOT EXISTS reminder_sound varchar(96) NOT NULL DEFAULT 'default',
        ADD COLUMN IF NOT EXISTS repeat_interval_minutes int
    `);

    // A reminder's due time is computed in the account's zone; the only
    // existing lookup is per-reminder, so give the user-level join a cheap path.
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_users_timezone
        ON auth.users (timezone)
        WHERE timezone IS NOT NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS auth.idx_users_timezone`);

    await queryRunner.query(`
      ALTER TABLE notification.notification_preferences
        DROP COLUMN IF EXISTS repeat_interval_minutes,
        DROP COLUMN IF EXISTS reminder_sound,
        DROP COLUMN IF EXISTS reminder_style,
        DROP COLUMN IF EXISTS hide_medication_name,
        DROP COLUMN IF EXISTS category_offers,
        DROP COLUMN IF EXISTS category_rewards,
        DROP COLUMN IF EXISTS category_health_tips,
        DROP COLUMN IF EXISTS category_product_news
    `);

    await queryRunner.query(`
      ALTER TABLE auth.users
        DROP COLUMN IF EXISTS country_code,
        DROP COLUMN IF EXISTS show_continuous_trends,
        DROP COLUMN IF EXISTS recorded_time_policy,
        DROP COLUMN IF EXISTS height_unit,
        DROP COLUMN IF EXISTS weight_unit,
        DROP COLUMN IF EXISTS clock_format,
        DROP COLUMN IF EXISTS timezone
    `);
  }
}
