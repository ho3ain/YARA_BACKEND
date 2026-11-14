import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Phase 4 — Scheduling, Booking & Finance (`booking` schema).
 *
 *  1. New `booking` schema with 14 tables (all FORCE RLS):
 *     bookings, booking_events, schedule_exceptions,
 *     service_scheduling_policies, payment_intents, payment_transactions,
 *     booking_refunds, platform_commissions, provider_payouts, promotions,
 *     pro_benefit_policies, cancellation_policies, payout_policies,
 *     attendance_events.
 *  2. Capacity model on `care_matching.provider_availability_slots`
 *     (`capacity_total` / `capacity_reserved`, default 1 = Phase 3 behavior).
 *  3. DB-level double-booking prevention: drop the single-active-reservation
 *     partial unique index, replace with a capacity trigger backstop
 *     (advisory lock + FOR UPDATE already serialize; trigger is the backstop).
 *  4. `slot_reservations.care_request_id` becomes nullable so standalone
 *     booking holds (no care request yet) can reserve slots.
 *  5. `booking-ops` service context added to the care_matching RLS policies
 *     the booking module touches (single-context atomicity, §17.1).
 *  6. Permissions `booking.operations.read/manage` (admin, super_admin).
 *  7. Seed rows: scheduling / cancellation / pro-benefit / payout policies
 *     (structure-ready, NOT in force — no invented commercial values).
 *
 * Down-migration note: re-adding `uq_slot_reservations_active_slot` and
 * `care_request_id NOT NULL` fails if capacity>1 or standalone-hold data
 * exists. The revert-chain test runs on an empty database, so it passes;
 * a production rollback would need data cleanup first.
 */
export class Phase4BookingFinance1799900002031 implements MigrationInterface {
  name = 'Phase4BookingFinance1799900002031';

  async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE SCHEMA IF NOT EXISTS booking`);

    // ── 1. Permission helper (mirrors care_matching.matching_has_permission) ──
    await q.query(`
      CREATE OR REPLACE FUNCTION booking.booking_has_permission(perm_code text)
      RETURNS boolean
      LANGUAGE sql
      STABLE
      AS $$
        SELECT EXISTS (
          SELECT 1
          FROM auth.users u
          JOIN auth.role_permissions rp ON rp.role = u.role
          JOIN auth.permissions p ON p.permission_id = rp.permission_id
          WHERE u.user_id = NULLIF(current_setting('app.user_id', true), '')::uuid
            AND u.status = 'active'
            AND p.code = perm_code
        )
      $$
    `);

    // ── 2. booking.bookings ──────────────────────────────────────────────
    await q.query(`
      CREATE TABLE IF NOT EXISTS booking.bookings (
        booking_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        booking_number varchar(40) NOT NULL UNIQUE,
        patient_user_id uuid NOT NULL REFERENCES auth.users(user_id) ON DELETE RESTRICT,
        provider_user_id uuid NOT NULL REFERENCES auth.users(user_id) ON DELETE RESTRICT,
        service_type_id uuid REFERENCES service_case.service_types(service_type_id) ON DELETE SET NULL,
        service_type_key varchar(80) NOT NULL DEFAULT 'text_consultation',
        slot_id uuid REFERENCES care_matching.provider_availability_slots(slot_id) ON DELETE SET NULL,
        slot_reservation_id uuid REFERENCES care_matching.slot_reservations(reservation_id) ON DELETE SET NULL,
        care_request_id uuid REFERENCES care_matching.care_requests(care_request_id) ON DELETE SET NULL,
        care_assignment_id uuid REFERENCES care_matching.care_assignments(assignment_id) ON DELETE SET NULL,
        service_case_id uuid REFERENCES service_case.service_cases(case_id) ON DELETE SET NULL,
        status varchar(24) NOT NULL DEFAULT 'HELD',
        idempotency_key varchar(128) NOT NULL,
        pricing_snapshot jsonb,
        hold_expires_at timestamptz,
        confirmed_at timestamptz,
        started_at timestamptz,
        completed_at timestamptz,
        cancelled_at timestamptz,
        cancellation_reason text,
        rescheduled_from_booking_id uuid,
        version int NOT NULL DEFAULT 1,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_bookings_patient_idempotency UNIQUE (patient_user_id, idempotency_key),
        CONSTRAINT chk_bookings_status CHECK (status IN ('HELD','CONFIRMED','IN_PROGRESS','COMPLETED','CANCELLED','EXPIRED','RESCHEDULED'))
      )
    `);
    await q.query(
      `CREATE INDEX IF NOT EXISTS ix_bookings_patient ON booking.bookings (patient_user_id, created_at DESC)`,
    );
    await q.query(
      `CREATE INDEX IF NOT EXISTS ix_bookings_provider ON booking.bookings (provider_user_id, status)`,
    );
    await q.query(
      `CREATE INDEX IF NOT EXISTS ix_bookings_slot ON booking.bookings (slot_id) WHERE slot_id IS NOT NULL`,
    );
    await q.query(
      `CREATE INDEX IF NOT EXISTS ix_bookings_case ON booking.bookings (service_case_id) WHERE service_case_id IS NOT NULL`,
    );

    // ── 3. booking.booking_events (append-only) ──────────────────────────
    await q.query(`
      CREATE TABLE IF NOT EXISTS booking.booking_events (
        event_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        booking_id uuid NOT NULL REFERENCES booking.bookings(booking_id) ON DELETE CASCADE,
        event_type varchar(80) NOT NULL,
        from_status varchar(24),
        to_status varchar(24),
        actor_user_id uuid REFERENCES auth.users(user_id) ON DELETE SET NULL,
        actor_role varchar(24),
        reason_code varchar(80),
        metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
        created_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    await q.query(
      `CREATE INDEX IF NOT EXISTS ix_booking_events_booking ON booking.booking_events (booking_id, created_at)`,
    );

    // ── 4. booking.schedule_exceptions ─────────────────────────────────
    await q.query(`
      CREATE TABLE IF NOT EXISTS booking.schedule_exceptions (
        exception_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        provider_user_id uuid NOT NULL REFERENCES auth.users(user_id) ON DELETE CASCADE,
        exception_date date NOT NULL,
        exception_type varchar(24) NOT NULL DEFAULT 'UNAVAILABLE',
        reason text,
        created_by uuid REFERENCES auth.users(user_id) ON DELETE SET NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_schedule_exceptions_provider_date UNIQUE (provider_user_id, exception_date),
        CONSTRAINT chk_schedule_exceptions_type CHECK (exception_type IN ('HOLIDAY','LEAVE','UNAVAILABLE'))
      )
    `);

    // ── 5. booking.service_scheduling_policies ─────────────────────────
    await q.query(`
      CREATE TABLE IF NOT EXISTS booking.service_scheduling_policies (
        policy_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        service_type_id uuid NOT NULL REFERENCES service_case.service_types(service_type_id) ON DELETE CASCADE,
        version int NOT NULL,
        duration_minutes int,
        buffer_before_minutes int NOT NULL DEFAULT 0,
        buffer_after_minutes int NOT NULL DEFAULT 0,
        capacity int NOT NULL DEFAULT 1,
        hold_ttl_minutes int,
        payment_timing varchar(24) NOT NULL DEFAULT 'prepayment',
        active boolean NOT NULL DEFAULT false,
        effective_from timestamptz,
        validation_status varchar(30) NOT NULL DEFAULT 'pending',
        approval_status varchar(40) NOT NULL DEFAULT 'awaiting_product_approval',
        config jsonb NOT NULL DEFAULT '{}'::jsonb,
        created_by uuid REFERENCES auth.users(user_id) ON DELETE SET NULL,
        approved_by uuid REFERENCES auth.users(user_id) ON DELETE SET NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_service_scheduling_policies_type_version UNIQUE (service_type_id, version),
        CONSTRAINT chk_service_scheduling_duration CHECK (duration_minutes IS NULL OR duration_minutes > 0),
        CONSTRAINT chk_service_scheduling_capacity CHECK (capacity >= 1),
        CONSTRAINT chk_service_scheduling_hold_ttl CHECK (hold_ttl_minutes IS NULL OR hold_ttl_minutes > 0),
        CONSTRAINT chk_service_scheduling_payment_timing CHECK (payment_timing IN ('prepayment','postpayment','deferred'))
      )
    `);
    await q.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_service_scheduling_policies_one_active
        ON booking.service_scheduling_policies (service_type_id) WHERE active = true
    `);

    // ── 6. booking.payment_intents ─────────────────────────────────────
    await q.query(`
      CREATE TABLE IF NOT EXISTS booking.payment_intents (
        intent_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        booking_id uuid NOT NULL REFERENCES booking.bookings(booking_id) ON DELETE CASCADE,
        patient_user_id uuid NOT NULL REFERENCES auth.users(user_id) ON DELETE RESTRICT,
        gateway varchar(50) NOT NULL DEFAULT 'unconfigured',
        payment_reference varchar(128) NOT NULL UNIQUE,
        authority varchar(128),
        amount_minor bigint NOT NULL,
        currency varchar(8) NOT NULL DEFAULT 'IRR',
        status varchar(30) NOT NULL DEFAULT 'CREATED',
        idempotency_key varchar(128) NOT NULL,
        transaction_reference varchar(128),
        verified_at timestamptz,
        failed_at timestamptz,
        expired_at timestamptz,
        refunded_minor bigint NOT NULL DEFAULT 0,
        callback_idempotency_key varchar(160),
        gateway_transaction_hash varchar(64),
        last_error_code varchar(200),
        verification_attempts int NOT NULL DEFAULT 0,
        policy_snapshot jsonb,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_payment_intents_idempotency UNIQUE (patient_user_id, idempotency_key),
        CONSTRAINT chk_payment_intents_amount CHECK (amount_minor > 0),
        CONSTRAINT chk_payment_intents_refunded CHECK (refunded_minor >= 0 AND refunded_minor <= amount_minor),
        CONSTRAINT chk_payment_intents_status CHECK (status IN ('CREATED','PENDING','AUTHORIZED','CAPTURED','FAILED','CANCELLED','PARTIALLY_REFUNDED','REFUNDED','EXPIRED','RECONCILIATION_REQUIRED'))
      )
    `);
    await q.query(
      `CREATE INDEX IF NOT EXISTS ix_payment_intents_booking ON booking.payment_intents (booking_id)`,
    );
    await q.query(
      `CREATE INDEX IF NOT EXISTS ix_payment_intents_patient ON booking.payment_intents (patient_user_id, created_at DESC)`,
    );
    await q.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_payment_intents_callback_key
        ON booking.payment_intents (callback_idempotency_key)
        WHERE callback_idempotency_key IS NOT NULL
    `);

    // ── 7. booking.payment_transactions (append-only attempt history) ──
    await q.query(`
      CREATE TABLE IF NOT EXISTS booking.payment_transactions (
        transaction_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        intent_id uuid NOT NULL REFERENCES booking.payment_intents(intent_id) ON DELETE CASCADE,
        attempt_no int NOT NULL,
        gateway varchar(50) NOT NULL,
        payment_reference varchar(128) NOT NULL,
        authority varchar(128),
        amount_minor bigint NOT NULL,
        currency varchar(8) NOT NULL,
        status varchar(30) NOT NULL,
        signature_hash varchar(64),
        payload_hash varchar(64),
        idempotency_key varchar(160),
        transaction_reference varchar(128),
        error_code varchar(200),
        received_at timestamptz NOT NULL DEFAULT now(),
        processed_at timestamptz,
        CONSTRAINT uq_payment_transactions_attempt UNIQUE (intent_id, attempt_no),
        CONSTRAINT chk_payment_transactions_amount CHECK (amount_minor >= 0)
      )
    `);
    await q.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_payment_transactions_callback_key
        ON booking.payment_transactions (idempotency_key)
        WHERE idempotency_key IS NOT NULL
    `);
    await q.query(
      `CREATE INDEX IF NOT EXISTS ix_payment_transactions_intent ON booking.payment_transactions (intent_id, attempt_no)`,
    );

    // ── 8. booking.booking_refunds ─────────────────────────────────────
    await q.query(`
      CREATE TABLE IF NOT EXISTS booking.booking_refunds (
        refund_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        booking_id uuid NOT NULL REFERENCES booking.bookings(booking_id) ON DELETE CASCADE,
        intent_id uuid NOT NULL REFERENCES booking.payment_intents(intent_id) ON DELETE CASCADE,
        amount_minor bigint NOT NULL,
        reason varchar(200) NOT NULL,
        idempotency_key varchar(128) NOT NULL,
        status varchar(30) NOT NULL DEFAULT 'REQUESTED',
        requested_by uuid REFERENCES auth.users(user_id) ON DELETE SET NULL,
        approved_by uuid REFERENCES auth.users(user_id) ON DELETE SET NULL,
        transaction_reference varchar(128),
        last_error_code varchar(200),
        completed_at timestamptz,
        policy_snapshot jsonb,
        requested_at timestamptz NOT NULL DEFAULT now(),
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_booking_refunds_idempotency UNIQUE (booking_id, idempotency_key),
        CONSTRAINT chk_booking_refunds_amount CHECK (amount_minor > 0),
        CONSTRAINT chk_booking_refunds_status CHECK (status IN ('REQUESTED','PENDING','SUCCEEDED','FAILED','PARTIAL','REJECTED','RECONCILIATION_REQUIRED'))
      )
    `);
    await q.query(
      `CREATE INDEX IF NOT EXISTS ix_booking_refunds_booking ON booking.booking_refunds (booking_id)`,
    );

    // ── 9. booking.platform_commissions ────────────────────────────────
    await q.query(`
      CREATE TABLE IF NOT EXISTS booking.platform_commissions (
        commission_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        booking_id uuid NOT NULL UNIQUE REFERENCES booking.bookings(booking_id) ON DELETE CASCADE,
        intent_id uuid REFERENCES booking.payment_intents(intent_id) ON DELETE SET NULL,
        provider_user_id uuid NOT NULL REFERENCES auth.users(user_id) ON DELETE RESTRICT,
        amount_minor bigint NOT NULL,
        provider_share_minor bigint NOT NULL,
        currency varchar(8) NOT NULL DEFAULT 'IRR',
        commission_bps int NOT NULL DEFAULT 0,
        share_decision_pending boolean NOT NULL DEFAULT true,
        rule_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
        created_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT chk_platform_commissions_amounts CHECK (amount_minor >= 0 AND provider_share_minor >= 0),
        CONSTRAINT chk_platform_commissions_bps CHECK (commission_bps >= 0 AND commission_bps <= 10000)
      )
    `);

    // ── 10. booking.provider_payouts ───────────────────────────────────
    await q.query(`
      CREATE TABLE IF NOT EXISTS booking.provider_payouts (
        payout_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        booking_id uuid NOT NULL REFERENCES booking.bookings(booking_id) ON DELETE CASCADE,
        provider_user_id uuid NOT NULL REFERENCES auth.users(user_id) ON DELETE RESTRICT,
        earning_id uuid REFERENCES consultation_commerce.provider_earnings(earning_id) ON DELETE SET NULL,
        amount_minor bigint NOT NULL,
        currency varchar(8) NOT NULL DEFAULT 'IRR',
        status varchar(24) NOT NULL DEFAULT 'PENDING',
        idempotency_key varchar(128) NOT NULL UNIQUE,
        hold_reason varchar(200),
        payment_reference varchar(160),
        confirmed_by uuid REFERENCES auth.users(user_id) ON DELETE SET NULL,
        confirmed_at timestamptz,
        paid_at timestamptz,
        policy_snapshot jsonb,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT chk_provider_payouts_amount CHECK (amount_minor >= 0),
        CONSTRAINT chk_provider_payouts_status CHECK (status IN ('PENDING','ELIGIBLE','PROCESSING','PAID','FAILED','REVERSED','ON_HOLD'))
      )
    `);
    await q.query(
      `CREATE INDEX IF NOT EXISTS ix_provider_payouts_provider ON booking.provider_payouts (provider_user_id, status)`,
    );
    await q.query(
      `CREATE INDEX IF NOT EXISTS ix_provider_payouts_booking ON booking.provider_payouts (booking_id)`,
    );

    // ── 11. booking.promotions ─────────────────────────────────────────
    await q.query(`
      CREATE TABLE IF NOT EXISTS booking.promotions (
        promotion_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        code varchar(40) NOT NULL UNIQUE,
        promotion_type varchar(24) NOT NULL DEFAULT 'PERCENTAGE',
        value_bps int,
        amount_minor bigint,
        max_uses int,
        used_count int NOT NULL DEFAULT 0,
        starts_at timestamptz,
        ends_at timestamptz,
        active boolean NOT NULL DEFAULT false,
        approval_status varchar(40) NOT NULL DEFAULT 'awaiting_product_approval',
        created_by uuid REFERENCES auth.users(user_id) ON DELETE SET NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT chk_promotions_type CHECK (promotion_type IN ('PERCENTAGE','FIXED_AMOUNT')),
        CONSTRAINT chk_promotions_value CHECK (
          (promotion_type = 'PERCENTAGE' AND value_bps IS NOT NULL AND value_bps > 0 AND value_bps <= 10000)
          OR (promotion_type = 'FIXED_AMOUNT' AND amount_minor IS NOT NULL AND amount_minor > 0)
        ),
        CONSTRAINT chk_promotions_uses CHECK (used_count >= 0 AND (max_uses IS NULL OR used_count <= max_uses))
      )
    `);

    // ── 12. booking.pro_benefit_policies ───────────────────────────────
    await q.query(`
      CREATE TABLE IF NOT EXISTS booking.pro_benefit_policies (
        policy_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        version int NOT NULL,
        discount_bps int NOT NULL DEFAULT 0,
        stacking varchar(24) NOT NULL DEFAULT 'none',
        enabled boolean NOT NULL DEFAULT false,
        active boolean NOT NULL DEFAULT false,
        effective_from timestamptz,
        validation_status varchar(30) NOT NULL DEFAULT 'pending',
        approval_status varchar(40) NOT NULL DEFAULT 'awaiting_product_approval',
        config jsonb NOT NULL DEFAULT '{}'::jsonb,
        created_by uuid REFERENCES auth.users(user_id) ON DELETE SET NULL,
        approved_by uuid REFERENCES auth.users(user_id) ON DELETE SET NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_pro_benefit_policies_version UNIQUE (version),
        CONSTRAINT chk_pro_benefit_discount CHECK (discount_bps >= 0 AND discount_bps <= 10000),
        CONSTRAINT chk_pro_benefit_stacking CHECK (stacking IN ('none','pro_first','promotion_first'))
      )
    `);
    await q.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_pro_benefit_policies_one_active
        ON booking.pro_benefit_policies (active) WHERE active = true
    `);

    // ── 13. booking.cancellation_policies ──────────────────────────────
    await q.query(`
      CREATE TABLE IF NOT EXISTS booking.cancellation_policies (
        policy_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        version int NOT NULL,
        free_cancellation_until_minutes int,
        cancellation_fee_minor bigint,
        refund_mode varchar(24) NOT NULL DEFAULT 'full',
        reschedule_allowed boolean NOT NULL DEFAULT true,
        reschedule_until_minutes int,
        active boolean NOT NULL DEFAULT false,
        effective_from timestamptz,
        validation_status varchar(30) NOT NULL DEFAULT 'pending',
        approval_status varchar(40) NOT NULL DEFAULT 'awaiting_product_approval',
        config jsonb NOT NULL DEFAULT '{}'::jsonb,
        created_by uuid REFERENCES auth.users(user_id) ON DELETE SET NULL,
        approved_by uuid REFERENCES auth.users(user_id) ON DELETE SET NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_cancellation_policies_version UNIQUE (version),
        CONSTRAINT chk_cancellation_fee CHECK (cancellation_fee_minor IS NULL OR cancellation_fee_minor >= 0),
        CONSTRAINT chk_cancellation_refund_mode CHECK (refund_mode IN ('full','partial','none'))
      )
    `);
    await q.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_cancellation_policies_one_active
        ON booking.cancellation_policies (active) WHERE active = true
    `);

    // ── 14. booking.payout_policies ────────────────────────────────────
    await q.query(`
      CREATE TABLE IF NOT EXISTS booking.payout_policies (
        policy_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        version int NOT NULL,
        mode varchar(24) NOT NULL DEFAULT 'manual_bank_transfer',
        settlement_calendar_days int[] NOT NULL DEFAULT '{14,28}',
        appeal_window_hours int NOT NULL DEFAULT 72,
        active boolean NOT NULL DEFAULT false,
        effective_from timestamptz,
        validation_status varchar(30) NOT NULL DEFAULT 'pending',
        approval_status varchar(40) NOT NULL DEFAULT 'awaiting_product_approval',
        config jsonb NOT NULL DEFAULT '{}'::jsonb,
        created_by uuid REFERENCES auth.users(user_id) ON DELETE SET NULL,
        approved_by uuid REFERENCES auth.users(user_id) ON DELETE SET NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_payout_policies_version UNIQUE (version),
        CONSTRAINT chk_payout_mode CHECK (mode IN ('manual_bank_transfer','automatic'))
      )
    `);
    await q.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_payout_policies_one_active
        ON booking.payout_policies (active) WHERE active = true
    `);

    // ── 15. booking.attendance_events (append-only) ────────────────────
    await q.query(`
      CREATE TABLE IF NOT EXISTS booking.attendance_events (
        attendance_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        booking_id uuid NOT NULL REFERENCES booking.bookings(booking_id) ON DELETE CASCADE,
        event_type varchar(24) NOT NULL,
        actor_user_id uuid REFERENCES auth.users(user_id) ON DELETE SET NULL,
        actor_role varchar(24),
        note text,
        metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
        created_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT chk_attendance_event_type CHECK (event_type IN ('PATIENT_JOINED','PROVIDER_JOINED','PATIENT_NO_SHOW','PROVIDER_NO_SHOW','PATIENT_DELAYED','PROVIDER_DELAYED','CONNECTION_INTERRUPTED','CONNECTION_RECOVERED'))
      )
    `);
    await q.query(
      `CREATE INDEX IF NOT EXISTS ix_attendance_events_booking ON booking.attendance_events (booking_id, created_at)`,
    );

    // ── 16. RLS: ENABLE + FORCE on all booking tables ──────────────────
    const bookingTables = [
      'bookings',
      'booking_events',
      'schedule_exceptions',
      'service_scheduling_policies',
      'payment_intents',
      'payment_transactions',
      'booking_refunds',
      'platform_commissions',
      'provider_payouts',
      'promotions',
      'pro_benefit_policies',
      'cancellation_policies',
      'payout_policies',
      'attendance_events',
    ];
    for (const t of bookingTables) {
      await q.query(`ALTER TABLE booking.${t} ENABLE ROW LEVEL SECURITY`);
      await q.query(`ALTER TABLE booking.${t} FORCE ROW LEVEL SECURITY`);
    }

    const actorExpr = `NULLIF(current_setting('app.user_id', true), '')::uuid`;
    const serviceRead = `NULLIF(current_setting('app.rls_service', true), '') IN ('booking-ops', 'matching-engine')`;
    const opsRead = `booking.booking_has_permission('booking.operations.read')`;
    const opsManage = `booking.booking_has_permission('booking.operations.manage')`;

    // bookings: patient own / provider own / service / ops
    await q.query(`
      CREATE POLICY bookings_read_v1 ON booking.bookings
      FOR SELECT USING (
        patient_user_id = ${actorExpr}
        OR provider_user_id = ${actorExpr}
        OR ${serviceRead}
        OR ${opsRead}
        OR ${opsManage}
      )
    `);
    await q.query(`
      CREATE POLICY bookings_write_v1 ON booking.bookings
      FOR ALL USING (
        patient_user_id = ${actorExpr}
        OR provider_user_id = ${actorExpr}
        OR ${serviceRead}
        OR ${opsManage}
      ) WITH CHECK (
        patient_user_id = ${actorExpr}
        OR provider_user_id = ${actorExpr}
        OR ${serviceRead}
        OR ${opsManage}
      )
    `);

    // booking_events: via booking ownership
    await q.query(`
      CREATE POLICY booking_events_read_v1 ON booking.booking_events
      FOR SELECT USING (
        ${serviceRead}
        OR ${opsRead}
        OR ${opsManage}
        OR EXISTS (
          SELECT 1 FROM booking.bookings b
          WHERE b.booking_id = booking_events.booking_id
            AND (b.patient_user_id = ${actorExpr} OR b.provider_user_id = ${actorExpr})
        )
      )
    `);
    await q.query(`
      CREATE POLICY booking_events_write_v1 ON booking.booking_events
      FOR ALL USING (
        ${serviceRead}
        OR ${opsManage}
        OR EXISTS (
          SELECT 1 FROM booking.bookings b
          WHERE b.booking_id = booking_events.booking_id
            AND (b.patient_user_id = ${actorExpr} OR b.provider_user_id = ${actorExpr})
        )
      ) WITH CHECK (
        ${serviceRead}
        OR ${opsManage}
        OR EXISTS (
          SELECT 1 FROM booking.bookings b
          WHERE b.booking_id = booking_events.booking_id
            AND (b.patient_user_id = ${actorExpr} OR b.provider_user_id = ${actorExpr})
        )
      )
    `);

    // schedule_exceptions: provider own / service / ops
    await q.query(`
      CREATE POLICY schedule_exceptions_read_v1 ON booking.schedule_exceptions
      FOR SELECT USING (
        provider_user_id = ${actorExpr}
        OR ${serviceRead}
        OR ${opsRead}
        OR ${opsManage}
      )
    `);
    await q.query(`
      CREATE POLICY schedule_exceptions_write_v1 ON booking.schedule_exceptions
      FOR ALL USING (
        provider_user_id = ${actorExpr}
        OR ${serviceRead}
        OR ${opsManage}
      ) WITH CHECK (
        provider_user_id = ${actorExpr}
        OR ${serviceRead}
        OR ${opsManage}
      )
    `);

    // service_scheduling_policies: active rows readable by any active user
    await q.query(`
      CREATE POLICY service_scheduling_policies_read_v1 ON booking.service_scheduling_policies
      FOR SELECT USING (
        (active = true AND EXISTS (SELECT 1 FROM auth.users u WHERE u.user_id = ${actorExpr} AND u.status = 'active'))
        OR ${serviceRead}
        OR ${opsRead}
        OR ${opsManage}
      )
    `);
    await q.query(`
      CREATE POLICY service_scheduling_policies_write_v1 ON booking.service_scheduling_policies
      FOR ALL USING (${serviceRead} OR ${opsManage})
      WITH CHECK (${serviceRead} OR ${opsManage})
    `);

    // payment_intents: patient own / service / ops
    await q.query(`
      CREATE POLICY payment_intents_read_v1 ON booking.payment_intents
      FOR SELECT USING (
        patient_user_id = ${actorExpr}
        OR ${serviceRead}
        OR ${opsRead}
        OR ${opsManage}
      )
    `);
    await q.query(`
      CREATE POLICY payment_intents_write_v1 ON booking.payment_intents
      FOR ALL USING (
        patient_user_id = ${actorExpr}
        OR ${serviceRead}
        OR ${opsManage}
      ) WITH CHECK (
        patient_user_id = ${actorExpr}
        OR ${serviceRead}
        OR ${opsManage}
      )
    `);

    // payment_transactions: via intent ownership
    await q.query(`
      CREATE POLICY payment_transactions_read_v1 ON booking.payment_transactions
      FOR SELECT USING (
        ${serviceRead}
        OR ${opsRead}
        OR ${opsManage}
        OR EXISTS (
          SELECT 1 FROM booking.payment_intents pi
          WHERE pi.intent_id = payment_transactions.intent_id
            AND pi.patient_user_id = ${actorExpr}
        )
      )
    `);
    await q.query(`
      CREATE POLICY payment_transactions_write_v1 ON booking.payment_transactions
      FOR ALL USING (
        ${serviceRead}
        OR ${opsManage}
        OR EXISTS (
          SELECT 1 FROM booking.payment_intents pi
          WHERE pi.intent_id = payment_transactions.intent_id
            AND pi.patient_user_id = ${actorExpr}
        )
      ) WITH CHECK (
        ${serviceRead}
        OR ${opsManage}
        OR EXISTS (
          SELECT 1 FROM booking.payment_intents pi
          WHERE pi.intent_id = payment_transactions.intent_id
            AND pi.patient_user_id = ${actorExpr}
        )
      )
    `);

    // booking_refunds: via booking ownership
    await q.query(`
      CREATE POLICY booking_refunds_read_v1 ON booking.booking_refunds
      FOR SELECT USING (
        ${serviceRead}
        OR ${opsRead}
        OR ${opsManage}
        OR EXISTS (
          SELECT 1 FROM booking.bookings b
          WHERE b.booking_id = booking_refunds.booking_id
            AND (b.patient_user_id = ${actorExpr} OR b.provider_user_id = ${actorExpr})
        )
      )
    `);
    await q.query(`
      CREATE POLICY booking_refunds_write_v1 ON booking.booking_refunds
      FOR ALL USING (
        ${serviceRead}
        OR ${opsManage}
        OR EXISTS (
          SELECT 1 FROM booking.bookings b
          WHERE b.booking_id = booking_refunds.booking_id
            AND (b.patient_user_id = ${actorExpr} OR b.provider_user_id = ${actorExpr})
        )
      ) WITH CHECK (
        ${serviceRead}
        OR ${opsManage}
        OR EXISTS (
          SELECT 1 FROM booking.bookings b
          WHERE b.booking_id = booking_refunds.booking_id
            AND (b.patient_user_id = ${actorExpr} OR b.provider_user_id = ${actorExpr})
        )
      )
    `);

    // platform_commissions: provider own / service / ops
    await q.query(`
      CREATE POLICY platform_commissions_read_v1 ON booking.platform_commissions
      FOR SELECT USING (
        provider_user_id = ${actorExpr}
        OR ${serviceRead}
        OR ${opsRead}
        OR ${opsManage}
      )
    `);
    await q.query(`
      CREATE POLICY platform_commissions_write_v1 ON booking.platform_commissions
      FOR ALL USING (
        ${serviceRead}
        OR ${opsManage}
      ) WITH CHECK (
        ${serviceRead}
        OR ${opsManage}
      )
    `);

    // provider_payouts: provider own / service / ops
    await q.query(`
      CREATE POLICY provider_payouts_read_v1 ON booking.provider_payouts
      FOR SELECT USING (
        provider_user_id = ${actorExpr}
        OR ${serviceRead}
        OR ${opsRead}
        OR ${opsManage}
      )
    `);
    await q.query(`
      CREATE POLICY provider_payouts_write_v1 ON booking.provider_payouts
      FOR ALL USING (
        ${serviceRead}
        OR ${opsManage}
      ) WITH CHECK (
        ${serviceRead}
        OR ${opsManage}
      )
    `);

    // promotions: ops + service only (codes validated server-side)
    await q.query(`
      CREATE POLICY promotions_read_v1 ON booking.promotions
      FOR SELECT USING (${serviceRead} OR ${opsRead} OR ${opsManage})
    `);
    await q.query(`
      CREATE POLICY promotions_write_v1 ON booking.promotions
      FOR ALL USING (${serviceRead} OR ${opsManage})
      WITH CHECK (${serviceRead} OR ${opsManage})
    `);

    // pro_benefit_policies / cancellation_policies / payout_policies:
    // active rows readable by any active user; writes ops/service only.
    for (const t of [
      'pro_benefit_policies',
      'cancellation_policies',
      'payout_policies',
    ]) {
      await q.query(`
        CREATE POLICY ${t}_read_v1 ON booking.${t}
        FOR SELECT USING (
          (active = true AND EXISTS (SELECT 1 FROM auth.users u WHERE u.user_id = ${actorExpr} AND u.status = 'active'))
          OR ${serviceRead}
          OR ${opsRead}
          OR ${opsManage}
        )
      `);
      await q.query(`
        CREATE POLICY ${t}_write_v1 ON booking.${t}
        FOR ALL USING (${serviceRead} OR ${opsManage})
        WITH CHECK (${serviceRead} OR ${opsManage})
      `);
    }

    // attendance_events: via booking ownership
    await q.query(`
      CREATE POLICY attendance_events_read_v1 ON booking.attendance_events
      FOR SELECT USING (
        ${serviceRead}
        OR ${opsRead}
        OR ${opsManage}
        OR EXISTS (
          SELECT 1 FROM booking.bookings b
          WHERE b.booking_id = attendance_events.booking_id
            AND (b.patient_user_id = ${actorExpr} OR b.provider_user_id = ${actorExpr})
        )
      )
    `);
    await q.query(`
      CREATE POLICY attendance_events_write_v1 ON booking.attendance_events
      FOR ALL USING (
        ${serviceRead}
        OR ${opsManage}
        OR EXISTS (
          SELECT 1 FROM booking.bookings b
          WHERE b.booking_id = attendance_events.booking_id
            AND (b.patient_user_id = ${actorExpr} OR b.provider_user_id = ${actorExpr})
        )
      ) WITH CHECK (
        ${serviceRead}
        OR ${opsManage}
        OR EXISTS (
          SELECT 1 FROM booking.bookings b
          WHERE b.booking_id = attendance_events.booking_id
            AND (b.patient_user_id = ${actorExpr} OR b.provider_user_id = ${actorExpr})
        )
      )
    `);

    // ── 17. Capacity model on provider_availability_slots ──────────────
    await q.query(`
      ALTER TABLE care_matching.provider_availability_slots
        ADD COLUMN IF NOT EXISTS capacity_total int NOT NULL DEFAULT 1,
        ADD COLUMN IF NOT EXISTS capacity_reserved int NOT NULL DEFAULT 0
    `);
    await q.query(`
      ALTER TABLE care_matching.provider_availability_slots
        ADD CONSTRAINT chk_slots_capacity_total CHECK (capacity_total >= 1),
        ADD CONSTRAINT chk_slots_capacity_reserved CHECK (capacity_reserved >= 0 AND capacity_reserved <= capacity_total)
    `);

    // ── 18. slot_reservations: nullable care_request_id + capacity trigger ──
    await q.query(`
      ALTER TABLE care_matching.slot_reservations
        ALTER COLUMN care_request_id DROP NOT NULL
    `);
    await q.query(
      `DROP INDEX IF EXISTS care_matching.uq_slot_reservations_active_slot`,
    );
    await q.query(`
      CREATE OR REPLACE FUNCTION care_matching.enforce_slot_capacity()
      RETURNS trigger
      LANGUAGE plpgsql
      AS $$
      DECLARE
        v_total int;
        v_active int;
      BEGIN
        SELECT capacity_total INTO v_total
        FROM care_matching.provider_availability_slots
        WHERE slot_id = NEW.slot_id;
        SELECT count(*) INTO v_active
        FROM care_matching.slot_reservations
        WHERE slot_id = NEW.slot_id
          AND status IN ('HELD', 'CONFIRMED');
        IF v_active >= v_total THEN
          RAISE EXCEPTION 'SLOT_CAPACITY_EXCEEDED: slot % has no remaining capacity', NEW.slot_id
            USING ERRCODE = '23505';
        END IF;
        RETURN NEW;
      END;
      $$
    `);
    await q.query(`
      DROP TRIGGER IF EXISTS trg_enforce_slot_capacity ON care_matching.slot_reservations
    `);
    await q.query(`
      CREATE TRIGGER trg_enforce_slot_capacity
        BEFORE INSERT ON care_matching.slot_reservations
        FOR EACH ROW EXECUTE FUNCTION care_matching.enforce_slot_capacity()
    `);

    // ── 19. care_matching RLS: add 'booking-ops' service context ───────
    // Only the tables the booking module touches are recreated; all other
    // policy clauses are preserved verbatim from migrations 02028/02030.
    const svc = `'matching-engine', 'safety-engine', 'pharmacist-ops', 'consultation-lifecycle-ops', 'intake-engine', 'booking-ops'`;
    const svcExpr = `NULLIF(current_setting('app.rls_service', true), '') = ANY (ARRAY[${svc}])`;

    const recreate = async (
      table: string,
      readName: string,
      readUsing: string,
      writeName: string,
      writeUsing: string,
      writeCheck: string,
    ) => {
      await q.query(`DROP POLICY IF EXISTS ${readName} ON care_matching.${table}`);
      await q.query(
        `CREATE POLICY ${readName} ON care_matching.${table} FOR SELECT USING (${readUsing})`,
      );
      await q.query(`DROP POLICY IF EXISTS ${writeName} ON care_matching.${table}`);
      await q.query(
        `CREATE POLICY ${writeName} ON care_matching.${table} FOR ALL USING (${writeUsing}) WITH CHECK (${writeCheck})`,
      );
    };

    await recreate(
      'provider_availability_slots',
      'provider_availability_slots_read_v1',
      `(provider_user_id = ${actorExpr} OR ${svcExpr} OR care_matching.matching_has_permission('matching.operations.read') OR care_matching.matching_has_permission('matching.operations.manage'))`,
      'provider_availability_slots_write_v1',
      `((provider_user_id = ${actorExpr} AND care_matching.matching_has_permission('provider.matching.work')) OR ${svcExpr} OR care_matching.matching_has_permission('matching.operations.manage'))`,
      `((provider_user_id = ${actorExpr} AND care_matching.matching_has_permission('provider.matching.work')) OR ${svcExpr} OR care_matching.matching_has_permission('matching.operations.manage'))`,
    );

    await recreate(
      'provider_availability_windows',
      'provider_availability_windows_read_v1',
      `(provider_user_id = ${actorExpr} OR ${svcExpr} OR care_matching.matching_has_permission('matching.operations.read') OR care_matching.matching_has_permission('matching.operations.manage'))`,
      'provider_availability_windows_write_v1',
      `((provider_user_id = ${actorExpr} AND care_matching.matching_has_permission('provider.matching.work')) OR ${svcExpr} OR care_matching.matching_has_permission('matching.operations.manage'))`,
      `((provider_user_id = ${actorExpr} AND care_matching.matching_has_permission('provider.matching.work')) OR ${svcExpr} OR care_matching.matching_has_permission('matching.operations.manage'))`,
    );

    await recreate(
      'provider_operational_profiles',
      'provider_op_profiles_read_v1',
      `(user_id = ${actorExpr} OR ${svcExpr} OR care_matching.matching_has_permission('matching.operations.read') OR care_matching.matching_has_permission('matching.operations.manage'))`,
      'provider_op_profiles_write_v1',
      `((user_id = ${actorExpr} AND care_matching.matching_has_permission('provider.matching.work')) OR ${svcExpr} OR care_matching.matching_has_permission('matching.operations.manage'))`,
      `((user_id = ${actorExpr} AND care_matching.matching_has_permission('provider.matching.work')) OR ${svcExpr} OR care_matching.matching_has_permission('matching.operations.manage'))`,
    );

    await recreate(
      'slot_reservations',
      'slot_reservations_read_v1',
      `(reserved_for_user_id = ${actorExpr} OR ${svcExpr} OR care_matching.matching_has_permission('matching.operations.read') OR EXISTS (SELECT 1 FROM care_matching.provider_availability_slots s WHERE s.slot_id = slot_reservations.slot_id AND s.provider_user_id = ${actorExpr}))`,
      'slot_reservations_write_v1',
      `(${svcExpr} OR reserved_for_user_id = ${actorExpr} OR care_matching.matching_has_permission('matching.operations.manage'))`,
      `(${svcExpr} OR reserved_for_user_id = ${actorExpr} OR care_matching.matching_has_permission('matching.operations.manage'))`,
    );

    await recreate(
      'care_requests',
      'care_requests_read_v1',
      `(owner_user_id = ${actorExpr} OR patient_user_id = ${actorExpr} OR ${svcExpr} OR care_matching.matching_has_permission('matching.operations.read') OR care_matching.matching_has_permission('matching.operations.manage') OR care_matching.provider_assigned_to_request(care_request_id, ${actorExpr}))`,
      'care_requests_write_v1',
      `(owner_user_id = ${actorExpr} OR ${svcExpr} OR care_matching.matching_has_permission('matching.operations.manage'))`,
      `(owner_user_id = ${actorExpr} OR ${svcExpr} OR care_matching.matching_has_permission('matching.operations.manage'))`,
    );

    await recreate(
      'care_assignments',
      'care_assignments_read_v1',
      `(provider_user_id = ${actorExpr} OR ${svcExpr} OR care_matching.matching_has_permission('matching.operations.read') OR care_matching.matching_has_permission('matching.operations.manage') OR EXISTS (SELECT 1 FROM care_matching.care_requests cr WHERE cr.care_request_id = care_assignments.care_request_id AND (cr.owner_user_id = ${actorExpr} OR cr.patient_user_id = ${actorExpr})))`,
      'care_assignments_write_v1',
      `(${svcExpr} OR care_matching.matching_has_permission('matching.operations.manage'))`,
      `(${svcExpr} OR care_matching.matching_has_permission('matching.operations.manage'))`,
    );

    await recreate(
      'domain_outbox_events',
      'domain_outbox_events_rls_v1',
      `(recipient_user_id = ${actorExpr} OR ${svcExpr} OR care_matching.matching_has_permission('matching.operations.read') OR care_matching.matching_has_permission('matching.operations.manage'))`,
      'domain_outbox_events_rls_v1',
      `(recipient_user_id = ${actorExpr} OR ${svcExpr} OR care_matching.matching_has_permission('matching.operations.read') OR care_matching.matching_has_permission('matching.operations.manage'))`,
      `(recipient_user_id = ${actorExpr} OR ${svcExpr} OR care_matching.matching_has_permission('matching.operations.manage'))`,
    );

    await recreate(
      'domain_outbox_attempts',
      'domain_outbox_attempts_rls_v1',
      `(${svcExpr} OR care_matching.matching_has_permission('matching.operations.read') OR care_matching.matching_has_permission('matching.operations.manage'))`,
      'domain_outbox_attempts_rls_v1',
      `(${svcExpr} OR care_matching.matching_has_permission('matching.operations.read') OR care_matching.matching_has_permission('matching.operations.manage'))`,
      `(${svcExpr} OR care_matching.matching_has_permission('matching.operations.manage'))`,
    );

    // ── 20. Permissions ────────────────────────────────────────────────
    const perms: Array<[string, string[]]> = [
      ['booking.operations.read', ['admin', 'super_admin']],
      ['booking.operations.manage', ['admin', 'super_admin']],
    ];
    for (const [code, roles] of perms) {
      await q.query(
        `INSERT INTO auth.permissions (code, description) VALUES ($1, $1) ON CONFLICT (code) DO NOTHING`,
        [code],
      );
      await q.query(
        `INSERT INTO auth.role_permissions (role, permission_id)
         SELECT r, permission_id
         FROM auth.permissions
         CROSS JOIN unnest($2::text[]) r
         WHERE code = $1
         ON CONFLICT DO NOTHING`,
        [code, roles],
      );
    }

    // ── 21. Seed policy rows (structure-ready, NOT in force) ───────────
    // No commercial value is invented: duration/TTL/fee/discount stay NULL/0
    // and approval_status stays 'awaiting_product_approval' until approved.
    await q.query(`
      INSERT INTO booking.service_scheduling_policies
        (service_type_id, version, duration_minutes, buffer_before_minutes,
         buffer_after_minutes, capacity, hold_ttl_minutes, payment_timing,
         active, validation_status, approval_status, config)
      SELECT service_type_id, 1, NULL, 0, 0, 1, NULL, 'prepayment',
             false, 'pending', 'awaiting_product_approval',
             '{"decision_pending": true, "source": "phase4_seed"}'::jsonb
      FROM service_case.service_types
      WHERE domain = 'pharmacist_services' AND key = 'text_consultation'
      ON CONFLICT DO NOTHING
    `);
    await q.query(`
      INSERT INTO booking.cancellation_policies
        (version, free_cancellation_until_minutes, cancellation_fee_minor,
         refund_mode, reschedule_allowed, reschedule_until_minutes,
         active, validation_status, approval_status, config)
      VALUES (1, NULL, NULL, 'full', true, NULL,
              false, 'pending', 'awaiting_product_approval',
              '{"decision_pending": true, "source": "phase4_seed", "absence_of_charge_default": true}'::jsonb)
      ON CONFLICT DO NOTHING
    `);
    await q.query(`
      INSERT INTO booking.pro_benefit_policies
        (version, discount_bps, stacking, enabled, active,
         validation_status, approval_status, config)
      VALUES (1, 0, 'none', false, false,
              'pending', 'awaiting_product_approval',
              '{"decision_pending": true, "source": "phase4_seed"}'::jsonb)
      ON CONFLICT DO NOTHING
    `);
    await q.query(`
      INSERT INTO booking.payout_policies
        (version, mode, settlement_calendar_days, appeal_window_hours,
         active, validation_status, approval_status, config)
      VALUES (1, 'manual_bank_transfer', '{14,28}', 72,
              false, 'pending', 'awaiting_product_approval',
              '{"decision_pending": true, "source": "phase4_seed", "mirrors": "consultation_lifecycle.lifecycle_policies"}'::jsonb)
      ON CONFLICT DO NOTHING
    `);
  }

  async down(q: QueryRunner): Promise<void> {
    // Restore care_matching policies without 'booking-ops' (verbatim 02028/02030).
    const actorExpr = `NULLIF(current_setting('app.user_id', true), '')::uuid`;
    const svc = `'matching-engine', 'safety-engine', 'pharmacist-ops', 'consultation-lifecycle-ops', 'intake-engine'`;
    const svcExpr = `NULLIF(current_setting('app.rls_service', true), '') = ANY (ARRAY[${svc}])`;

    const recreate = async (
      table: string,
      readName: string,
      readUsing: string,
      writeName: string,
      writeUsing: string,
      writeCheck: string,
    ) => {
      await q.query(`DROP POLICY IF EXISTS ${readName} ON care_matching.${table}`);
      await q.query(
        `CREATE POLICY ${readName} ON care_matching.${table} FOR SELECT USING (${readUsing})`,
      );
      await q.query(`DROP POLICY IF EXISTS ${writeName} ON care_matching.${table}`);
      await q.query(
        `CREATE POLICY ${writeName} ON care_matching.${table} FOR ALL USING (${writeUsing}) WITH CHECK (${writeCheck})`,
      );
    };

    await recreate(
      'provider_availability_slots',
      'provider_availability_slots_read_v1',
      `(provider_user_id = ${actorExpr} OR ${svcExpr} OR care_matching.matching_has_permission('matching.operations.read') OR care_matching.matching_has_permission('matching.operations.manage'))`,
      'provider_availability_slots_write_v1',
      `((provider_user_id = ${actorExpr} AND care_matching.matching_has_permission('provider.matching.work')) OR ${svcExpr} OR care_matching.matching_has_permission('matching.operations.manage'))`,
      `((provider_user_id = ${actorExpr} AND care_matching.matching_has_permission('provider.matching.work')) OR ${svcExpr} OR care_matching.matching_has_permission('matching.operations.manage'))`,
    );
    await recreate(
      'provider_availability_windows',
      'provider_availability_windows_read_v1',
      `(provider_user_id = ${actorExpr} OR ${svcExpr} OR care_matching.matching_has_permission('matching.operations.read') OR care_matching.matching_has_permission('matching.operations.manage'))`,
      'provider_availability_windows_write_v1',
      `((provider_user_id = ${actorExpr} AND care_matching.matching_has_permission('provider.matching.work')) OR ${svcExpr} OR care_matching.matching_has_permission('matching.operations.manage'))`,
      `((provider_user_id = ${actorExpr} AND care_matching.matching_has_permission('provider.matching.work')) OR ${svcExpr} OR care_matching.matching_has_permission('matching.operations.manage'))`,
    );
    await recreate(
      'provider_operational_profiles',
      'provider_op_profiles_read_v1',
      `(user_id = ${actorExpr} OR ${svcExpr} OR care_matching.matching_has_permission('matching.operations.read') OR care_matching.matching_has_permission('matching.operations.manage'))`,
      'provider_op_profiles_write_v1',
      `((user_id = ${actorExpr} AND care_matching.matching_has_permission('provider.matching.work')) OR ${svcExpr} OR care_matching.matching_has_permission('matching.operations.manage'))`,
      `((user_id = ${actorExpr} AND care_matching.matching_has_permission('provider.matching.work')) OR ${svcExpr} OR care_matching.matching_has_permission('matching.operations.manage'))`,
    );
    await recreate(
      'slot_reservations',
      'slot_reservations_read_v1',
      `(reserved_for_user_id = ${actorExpr} OR ${svcExpr} OR care_matching.matching_has_permission('matching.operations.read') OR EXISTS (SELECT 1 FROM care_matching.provider_availability_slots s WHERE s.slot_id = slot_reservations.slot_id AND s.provider_user_id = ${actorExpr}))`,
      'slot_reservations_write_v1',
      `(${svcExpr} OR reserved_for_user_id = ${actorExpr} OR care_matching.matching_has_permission('matching.operations.manage'))`,
      `(${svcExpr} OR reserved_for_user_id = ${actorExpr} OR care_matching.matching_has_permission('matching.operations.manage'))`,
    );
    await recreate(
      'care_requests',
      'care_requests_read_v1',
      `(owner_user_id = ${actorExpr} OR patient_user_id = ${actorExpr} OR ${svcExpr} OR care_matching.matching_has_permission('matching.operations.read') OR care_matching.matching_has_permission('matching.operations.manage') OR care_matching.provider_assigned_to_request(care_request_id, ${actorExpr}))`,
      'care_requests_write_v1',
      `(owner_user_id = ${actorExpr} OR ${svcExpr} OR care_matching.matching_has_permission('matching.operations.manage'))`,
      `(owner_user_id = ${actorExpr} OR ${svcExpr} OR care_matching.matching_has_permission('matching.operations.manage'))`,
    );
    await recreate(
      'care_assignments',
      'care_assignments_read_v1',
      `(provider_user_id = ${actorExpr} OR ${svcExpr} OR care_matching.matching_has_permission('matching.operations.read') OR care_matching.matching_has_permission('matching.operations.manage') OR EXISTS (SELECT 1 FROM care_matching.care_requests cr WHERE cr.care_request_id = care_assignments.care_request_id AND (cr.owner_user_id = ${actorExpr} OR cr.patient_user_id = ${actorExpr})))`,
      'care_assignments_write_v1',
      `(${svcExpr} OR care_matching.matching_has_permission('matching.operations.manage'))`,
      `(${svcExpr} OR care_matching.matching_has_permission('matching.operations.manage'))`,
    );
    await recreate(
      'domain_outbox_events',
      'domain_outbox_events_rls_v1',
      `(recipient_user_id = ${actorExpr} OR ${svcExpr} OR care_matching.matching_has_permission('matching.operations.read') OR care_matching.matching_has_permission('matching.operations.manage'))`,
      'domain_outbox_events_rls_v1',
      `(recipient_user_id = ${actorExpr} OR ${svcExpr} OR care_matching.matching_has_permission('matching.operations.read') OR care_matching.matching_has_permission('matching.operations.manage'))`,
      `(recipient_user_id = ${actorExpr} OR ${svcExpr} OR care_matching.matching_has_permission('matching.operations.manage'))`,
    );
    await recreate(
      'domain_outbox_attempts',
      'domain_outbox_attempts_rls_v1',
      `(${svcExpr} OR care_matching.matching_has_permission('matching.operations.read') OR care_matching.matching_has_permission('matching.operations.manage'))`,
      'domain_outbox_attempts_rls_v1',
      `(${svcExpr} OR care_matching.matching_has_permission('matching.operations.read') OR care_matching.matching_has_permission('matching.operations.manage'))`,
      `(${svcExpr} OR care_matching.matching_has_permission('matching.operations.manage'))`,
    );

    // Restore single-active-reservation unique index + NOT NULL.
    await q.query(
      `DROP TRIGGER IF EXISTS trg_enforce_slot_capacity ON care_matching.slot_reservations`,
    );
    await q.query(
      `DROP FUNCTION IF EXISTS care_matching.enforce_slot_capacity()`,
    );
    await q.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_slot_reservations_active_slot
        ON care_matching.slot_reservations (slot_id)
        WHERE status IN ('HELD', 'CONFIRMED')
    `);
    await q.query(`
      ALTER TABLE care_matching.slot_reservations
        ALTER COLUMN care_request_id SET NOT NULL
    `);
    await q.query(`
      ALTER TABLE care_matching.provider_availability_slots
        DROP CONSTRAINT IF EXISTS chk_slots_capacity_total,
        DROP CONSTRAINT IF EXISTS chk_slots_capacity_reserved,
        DROP COLUMN IF EXISTS capacity_total,
        DROP COLUMN IF EXISTS capacity_reserved
    `);

    await q.query(`DROP SCHEMA IF EXISTS booking CASCADE`);

    const codes = ['booking.operations.read', 'booking.operations.manage'];
    await q.query(
      `DELETE FROM auth.role_permissions WHERE permission_id IN (
        SELECT permission_id FROM auth.permissions WHERE code = ANY($1::text[])
      )`,
      [codes],
    );
    await q.query(`DELETE FROM auth.permissions WHERE code = ANY($1::text[])`, [
      codes,
    ]);
  }
}
