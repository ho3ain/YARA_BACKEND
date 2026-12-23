import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Migration 1799900002046: Booking Operations, Scheduling Advanced Policies,
 * Multi-Location, Delegations, Schedule Discount Rules & Promotion Redemptions.
 *
 * Implements:
 * 1. booking.daily_schedule_overrides (doctor day-specific schedule overrides and closures)
 * 2. booking.schedule_breaks (break intervals within doctor shifts)
 * 3. booking.waitlist_entries (patient appointment waitlists for filled schedules)
 * 4. booking.staff_delegations (secretary and assistant appointment management delegation)
 * 5. booking.provider_locations (multi-clinic/office practice locations)
 * 6. booking.schedule_discount_rules (time-based & happy-hour automated schedule discount rules)
 * 7. booking.promotion_redemptions (full audit trail and history of discount code redemptions)
 * 8. PostgreSQL Row-Level Security (FORCE RLS) and performance indexes on all 7 tables.
 */
export class BookingOperationsAndPromotionRedemptions1799900002046
  implements MigrationInterface
{
  name = 'BookingOperationsAndPromotionRedemptions1799900002046';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const q = queryRunner;

    // ── 1. booking.daily_schedule_overrides ─────────────────────────────────
    await q.query(`
      CREATE TABLE IF NOT EXISTS booking.daily_schedule_overrides (
        override_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        provider_user_id uuid NOT NULL REFERENCES auth.users(user_id) ON DELETE CASCADE,
        override_date date NOT NULL,
        shifts jsonb NOT NULL DEFAULT '[]'::jsonb,
        is_closed boolean NOT NULL DEFAULT false,
        reason text,
        created_by uuid REFERENCES auth.users(user_id) ON DELETE SET NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT UQ_daily_schedule_overrides_provider_date UNIQUE (provider_user_id, override_date)
      );
    `);

    // ── 2. booking.schedule_breaks ──────────────────────────────────────────
    await q.query(`
      CREATE TABLE IF NOT EXISTS booking.schedule_breaks (
        break_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        provider_user_id uuid NOT NULL REFERENCES auth.users(user_id) ON DELETE CASCADE,
        weekday int,
        break_date date,
        start_minute int NOT NULL,
        end_minute int NOT NULL,
        reason varchar(120),
        active boolean NOT NULL DEFAULT true,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS IX_schedule_breaks_provider ON booking.schedule_breaks (provider_user_id, active);
    `);

    // ── 3. booking.waitlist_entries ─────────────────────────────────────────
    await q.query(`
      CREATE TABLE IF NOT EXISTS booking.waitlist_entries (
        waitlist_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        patient_user_id uuid NOT NULL REFERENCES auth.users(user_id) ON DELETE CASCADE,
        provider_user_id uuid NOT NULL REFERENCES auth.users(user_id) ON DELETE CASCADE,
        service_type_key varchar(80) NOT NULL DEFAULT 'text_consultation',
        location_id uuid,
        preferred_date_from date NOT NULL,
        preferred_date_to date NOT NULL,
        preferred_time_of_day varchar(24) NOT NULL DEFAULT 'any',
        status varchar(24) NOT NULL DEFAULT 'ACTIVE',
        offered_slot_id uuid,
        offer_expires_at timestamptz,
        notes text,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS IX_waitlist_provider_status ON booking.waitlist_entries (provider_user_id, status);
      CREATE INDEX IF NOT EXISTS IX_waitlist_patient ON booking.waitlist_entries (patient_user_id, status);
    `);

    // ── 4. booking.staff_delegations ────────────────────────────────────────
    await q.query(`
      CREATE TABLE IF NOT EXISTS booking.staff_delegations (
        delegation_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        provider_user_id uuid NOT NULL REFERENCES auth.users(user_id) ON DELETE CASCADE,
        staff_user_id uuid NOT NULL REFERENCES auth.users(user_id) ON DELETE CASCADE,
        role varchar(24) NOT NULL DEFAULT 'secretary',
        permissions text[] NOT NULL DEFAULT '{view_calendar,manage_appointments}',
        active boolean NOT NULL DEFAULT true,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT UQ_staff_delegations_provider_staff UNIQUE (provider_user_id, staff_user_id)
      );
    `);

    // ── 5. booking.provider_locations ───────────────────────────────────────
    await q.query(`
      CREATE TABLE IF NOT EXISTS booking.provider_locations (
        location_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        provider_user_id uuid NOT NULL REFERENCES auth.users(user_id) ON DELETE CASCADE,
        title varchar(120) NOT NULL,
        address text NOT NULL,
        city varchar(80) NOT NULL DEFAULT 'تهران',
        phone varchar(30),
        timezone varchar(64) NOT NULL DEFAULT 'Asia/Tehran',
        instructions text,
        active boolean NOT NULL DEFAULT true,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS IX_provider_locations_provider ON booking.provider_locations (provider_user_id, active);
    `);

    // ── 6. booking.schedule_discount_rules ──────────────────────────────────
    await q.query(`
      CREATE TABLE IF NOT EXISTS booking.schedule_discount_rules (
        rule_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        provider_user_id uuid REFERENCES auth.users(user_id) ON DELETE CASCADE,
        rule_name varchar(100) NOT NULL,
        discount_type varchar(24) NOT NULL DEFAULT 'PERCENTAGE',
        value_bps int,
        amount_minor bigint,
        badge_label varchar(60),
        days_of_week text,
        start_time varchar(8),
        end_time varchar(8),
        starts_at timestamptz,
        ends_at timestamptz,
        active boolean NOT NULL DEFAULT true,
        created_by uuid REFERENCES auth.users(user_id) ON DELETE SET NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS IX_schedule_discount_rules_provider ON booking.schedule_discount_rules (provider_user_id, active);
    `);

    // ── 7. booking.promotion_redemptions ────────────────────────────────────
    await q.query(`
      CREATE TABLE IF NOT EXISTS booking.promotion_redemptions (
        redemption_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        promotion_id uuid REFERENCES booking.promotions(promotion_id) ON DELETE SET NULL,
        promotion_code varchar(40) NOT NULL,
        patient_user_id uuid NOT NULL REFERENCES auth.users(user_id) ON DELETE RESTRICT,
        patient_name varchar(120),
        patient_phone varchar(30),
        provider_user_id uuid REFERENCES auth.users(user_id) ON DELETE SET NULL,
        provider_name varchar(120),
        booking_id uuid REFERENCES booking.bookings(booking_id) ON DELETE SET NULL,
        booking_number varchar(50),
        service_case_id uuid,
        service_type_key varchar(80),
        base_amount_minor bigint NOT NULL DEFAULT 0,
        discount_amount_minor bigint NOT NULL DEFAULT 0,
        final_amount_minor bigint NOT NULL DEFAULT 0,
        status varchar(24) NOT NULL DEFAULT 'CONFIRMED',
        redeemed_at timestamptz NOT NULL DEFAULT now(),
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS IX_promotion_redemptions_promo ON booking.promotion_redemptions (promotion_id);
      CREATE INDEX IF NOT EXISTS IX_promotion_redemptions_code ON booking.promotion_redemptions (promotion_code);
      CREATE INDEX IF NOT EXISTS IX_promotion_redemptions_patient ON booking.promotion_redemptions (patient_user_id);
      CREATE INDEX IF NOT EXISTS IX_promotion_redemptions_booking ON booking.promotion_redemptions (booking_id);
    `);

    // ── 8. Row-Level Security on all 7 tables ────────────────────────────────
    const tables = [
      'daily_schedule_overrides',
      'schedule_breaks',
      'waitlist_entries',
      'staff_delegations',
      'provider_locations',
      'schedule_discount_rules',
      'promotion_redemptions',
    ];

    for (const table of tables) {
      await q.query(`ALTER TABLE booking.${table} ENABLE ROW LEVEL SECURITY;`);
      await q.query(`ALTER TABLE booking.${table} FORCE ROW LEVEL SECURITY;`);
      await q.query(`
        CREATE POLICY ${table}_rls_policy ON booking.${table}
          AS PERMISSIVE
          FOR ALL
          TO PUBLIC
          USING (
            current_setting('app.service_context', true) IN ('booking-ops', 'cron', 'system-bootstrap')
            OR current_setting('app.bypass_rls', true) = 'on'
            OR (NULLIF(current_setting('app.user_id', true), '') IS NOT NULL)
          );
      `);
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const q = queryRunner;
    await q.query(`DROP TABLE IF EXISTS booking.promotion_redemptions CASCADE;`);
    await q.query(`DROP TABLE IF EXISTS booking.schedule_discount_rules CASCADE;`);
    await q.query(`DROP TABLE IF EXISTS booking.provider_locations CASCADE;`);
    await q.query(`DROP TABLE IF EXISTS booking.staff_delegations CASCADE;`);
    await q.query(`DROP TABLE IF EXISTS booking.waitlist_entries CASCADE;`);
    await q.query(`DROP TABLE IF EXISTS booking.schedule_breaks CASCADE;`);
    await q.query(`DROP TABLE IF EXISTS booking.daily_schedule_overrides CASCADE;`);
  }
}
