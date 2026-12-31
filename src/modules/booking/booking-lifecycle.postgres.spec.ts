import { randomUUID } from 'crypto';
import { DataSource } from 'typeorm';

import { BookingService } from './booking.service';
import {
  BookingPaymentService,
  SandboxBookingGateway,
} from './payment.service';
import { SchedulingService } from './scheduling.service';
import { PricingService } from './pricing.service';
import { PolicyService } from './policy.service';
import { BookingPaymentLifecycleRecovery1799900002050 } from '../../migrations/1799900002050-BookingPaymentLifecycleRecovery';
import { BookingSlotIdentityAndCatalogApprovalGuard1799900002051 } from '../../migrations/1799900002051-BookingSlotIdentityAndCatalogApprovalGuard';
import { ScheduleDiscountWeekdayIdentity1799900002052 } from '../../migrations/1799900002052-ScheduleDiscountWeekdayIdentity';
import { WalletService } from '../consultation-commerce/services/wallet.service';
import {
  UserWallet,
  WalletLedgerEntry,
} from '../consultation-commerce/entities/commerce.entity';

/**
 * Focused real-PostgreSQL lifecycle tests. The database must be disposable and
 * explicitly named *_test; no production database is used by this suite.
 */
const database = process.env.YARA_BOOKING_TEST_DB;
const describeDb = database?.endsWith('_test') ? describe : describe.skip;

const SCHEMA_SQL = `
CREATE SCHEMA booking;
CREATE SCHEMA care_matching;
CREATE SCHEMA notification;
CREATE SCHEMA consultation_commerce;
CREATE SCHEMA service_case;
CREATE SCHEMA user_profiles;

CREATE TABLE user_profiles.patients (
  patient_id uuid PRIMARY KEY,
  user_id uuid NOT NULL UNIQUE,
  first_name varchar(80),
  last_name varchar(80)
);

CREATE TABLE user_profiles.doctors (
  doctor_id uuid PRIMARY KEY,
  user_id uuid NOT NULL UNIQUE,
  first_name varchar(100),
  last_name varchar(100),
  profile_picture_url varchar(500)
);

CREATE TABLE user_profiles.pharmacists (
  pharmacist_id uuid PRIMARY KEY,
  user_id uuid NOT NULL UNIQUE,
  first_name varchar(100),
  last_name varchar(100),
  profile_picture_url varchar(255)
);

CREATE TABLE user_profiles.provider_applications (
  application_id uuid PRIMARY KEY,
  user_id uuid NOT NULL UNIQUE,
  provider_type varchar(16) NOT NULL,
  eligibility_status varchar(16) NOT NULL DEFAULT 'active'
);

CREATE TABLE user_profiles.provider_service_requirements (
  requirement_id uuid PRIMARY KEY,
  service_type_id uuid NOT NULL,
  provider_type varchar(16) NOT NULL,
  consultation_mode varchar(50) NOT NULL,
  duration_minutes int,
  version int NOT NULL DEFAULT 1,
  status varchar(16) NOT NULL DEFAULT 'active'
);

CREATE TABLE user_profiles.provider_service_authorizations (
  authorization_id uuid PRIMARY KEY,
  user_id uuid NOT NULL,
  application_id uuid NOT NULL,
  service_type_id uuid NOT NULL,
  requirement_version int NOT NULL,
  status varchar(16) NOT NULL,
  expires_at timestamptz NOT NULL
);

-- The connection table is canonical public schema, just like production.
CREATE TABLE public.connections (
  id uuid PRIMARY KEY,
  requester_person_id uuid NOT NULL,
  acceptor_account_id uuid NOT NULL,
  acceptor_person_id uuid NOT NULL,
  target_person_id uuid NOT NULL,
  connection_type varchar(50) NOT NULL,
  permissions text NOT NULL,
  status varchar(20) NOT NULL DEFAULT 'active',
  expires_at timestamptz,
  revoked_at timestamptz
);

CREATE TABLE booking.pro_benefit_policies (
  policy_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  version int NOT NULL,
  discount_bps int NOT NULL DEFAULT 0,
  stacking varchar(30) NOT NULL DEFAULT 'none',
  enabled boolean NOT NULL DEFAULT false,
  active boolean NOT NULL DEFAULT true,
  validation_status varchar(30) NOT NULL DEFAULT 'validated',
  approval_status varchar(40) NOT NULL DEFAULT 'product_approved',
  effective_from timestamptz
);

CREATE TABLE booking.schedule_discount_rules (
  rule_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_user_id uuid,
  rule_name varchar(100) NOT NULL,
  discount_type varchar(24) NOT NULL DEFAULT 'PERCENTAGE',
  value_bps int,
  amount_minor bigint,
  badge_label varchar(60),
  days_of_week int[],
  start_time varchar(8),
  end_time varchar(8),
  starts_at timestamptz,
  ends_at timestamptz,
  active boolean NOT NULL DEFAULT true,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE booking.bookings (
  booking_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_number varchar(40) NOT NULL UNIQUE,
  patient_user_id uuid NOT NULL,
  provider_user_id uuid NOT NULL,
  service_type_id uuid,
  service_type_key varchar(80) NOT NULL DEFAULT 'text_consultation',
  slot_id uuid,
  slot_reservation_id uuid,
  care_request_id uuid,
  care_assignment_id uuid,
  service_case_id uuid,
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
  created_by_user_id uuid,
  payer_user_id uuid,
  subject_mode varchar(24) NOT NULL DEFAULT 'self',
  care_circle_connection_id uuid,
  new_patient_details jsonb,
  subject_display_name varchar(160),
  CONSTRAINT chk_bookings_status CHECK (status IN
    ('HELD','PENDING_CONFIRMATION','CONFIRMED','IN_PROGRESS','COMPLETED',
     'CANCELLED','EXPIRED','RESCHEDULED','REJECTED','NO_SHOW'))
);
CREATE UNIQUE INDEX uq_bookings_patient_idempotency
  ON booking.bookings (patient_user_id, idempotency_key);

CREATE TABLE booking.provider_locations (
  location_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_user_id uuid NOT NULL,
  title varchar(120) NOT NULL,
  address text NOT NULL,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE booking.booking_events (
  event_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id uuid NOT NULL,
  event_type varchar(80) NOT NULL,
  from_status varchar(24),
  to_status varchar(24),
  actor_user_id uuid,
  actor_role varchar(24),
  reason_code varchar(80),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE booking.payment_intents (
  intent_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id uuid NOT NULL,
  patient_user_id uuid NOT NULL,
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
  callback_idempotency_key varchar(128),
  gateway_transaction_hash varchar(64),
  last_error_code varchar(200),
  verification_attempts int NOT NULL DEFAULT 0,
  policy_snapshot jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_payment_intents_idempotency UNIQUE (patient_user_id, idempotency_key),
  CONSTRAINT chk_payment_intents_status CHECK (status IN
    ('CREATED','PENDING','AUTHORIZED','CAPTURED','FAILED','CANCELLED',
     'PARTIALLY_REFUNDED','REFUNDED','EXPIRED','RECONCILIATION_REQUIRED'))
);
CREATE UNIQUE INDEX uq_payment_intents_callback_key
  ON booking.payment_intents (callback_idempotency_key)
  WHERE callback_idempotency_key IS NOT NULL;

CREATE TABLE booking.payment_transactions (
  transaction_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  intent_id uuid NOT NULL,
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
  CONSTRAINT uq_payment_transactions_callback_key UNIQUE (idempotency_key)
);

CREATE TABLE booking.booking_refunds (
  refund_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id uuid NOT NULL,
  intent_id uuid NOT NULL,
  amount_minor bigint NOT NULL,
  reason varchar(200) NOT NULL,
  idempotency_key varchar(128) NOT NULL,
  status varchar(30) NOT NULL DEFAULT 'REQUESTED',
  requested_by uuid,
  approved_by uuid,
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
);

CREATE TABLE booking.schedule_exceptions (
  exception_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_user_id uuid NOT NULL,
  exception_date date NOT NULL,
  exception_type varchar(24) NOT NULL,
  reason text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Mirror migrations 2028 + 2031 + 2051: identity remains provider/time,
-- while booking slots carry their exact service and optional active location.
CREATE TABLE care_matching.provider_availability_slots (
  slot_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_user_id uuid NOT NULL,
  service_type_key varchar(80),
  location_id uuid REFERENCES booking.provider_locations(location_id) ON DELETE SET NULL,
  modality varchar(32) NOT NULL DEFAULT 'text_consultation',
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  status varchar(24) NOT NULL DEFAULT 'AVAILABLE'
    CHECK (status IN ('AVAILABLE','HELD','BOOKED','BLOCKED','EXPIRED')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  capacity_total int NOT NULL DEFAULT 1,
  capacity_reserved int NOT NULL DEFAULT 0,
  CHECK (ends_at > starts_at),
  CHECK (capacity_total >= 1),
  CHECK (capacity_reserved >= 0 AND capacity_reserved <= capacity_total)
);

CREATE TABLE care_matching.provider_availability_windows (
  window_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_user_id uuid NOT NULL,
  weekday int NOT NULL,
  start_minute int NOT NULL,
  end_minute int NOT NULL,
  modality varchar(32) NOT NULL DEFAULT 'any',
  active boolean NOT NULL DEFAULT true,
  location_id uuid REFERENCES booking.provider_locations(location_id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE care_matching.slot_reservations (
  reservation_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slot_id uuid NOT NULL,
  reserved_for_user_id uuid NOT NULL,
  status varchar(24) NOT NULL DEFAULT 'HELD',
  -- This is intentionally NOT NULL, matching the production schema.
  expires_at timestamptz NOT NULL,
  confirmed_at timestamptz,
  released_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_slot_reservations_status CHECK
    (status IN ('HELD','CONFIRMED','RELEASED','EXPIRED'))
);

CREATE TABLE care_matching.provider_operational_profiles (
  user_id uuid PRIMARY KEY,
  timezone varchar(80) NOT NULL DEFAULT 'Asia/Tehran'
);

CREATE TABLE service_case.service_types (
  service_type_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key varchar(80) NOT NULL,
  name_fa varchar(160),
  active boolean NOT NULL DEFAULT true,
  version int NOT NULL DEFAULT 1,
  validation_status varchar(30) NOT NULL DEFAULT 'validated',
  approval_status varchar(40) NOT NULL DEFAULT 'product_approved',
  effective_from timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE FUNCTION user_profiles.provider_is_eligible(provider uuid, service uuid DEFAULT NULL)
RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (
    SELECT 1
    FROM user_profiles.provider_service_authorizations sa
    JOIN user_profiles.provider_applications a
      ON a.application_id = sa.application_id AND a.user_id = sa.user_id
    JOIN service_case.service_types st ON st.service_type_id = sa.service_type_id
    JOIN user_profiles.provider_service_requirements req
      ON req.service_type_id = sa.service_type_id
     AND req.version = sa.requirement_version
    WHERE sa.user_id = provider
      AND (service IS NULL OR sa.service_type_id = service)
      AND sa.status = 'authorized' AND sa.expires_at > now()
      AND a.eligibility_status = 'active'
      AND req.status = 'active' AND req.provider_type = a.provider_type
      AND st.active = true AND st.approval_status = 'product_approved'
  )
$$;

CREATE TABLE service_case.pricing_configs (
  pricing_config_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  service_type_id uuid NOT NULL,
  version int NOT NULL,
  amount_minor bigint NOT NULL,
  currency varchar(8) NOT NULL,
  commission_bps int NOT NULL DEFAULT 0,
  provider_share_minor bigint,
  platform_share_minor bigint,
  active boolean NOT NULL DEFAULT true,
  effective_from timestamptz,
  validation_status varchar(30) NOT NULL DEFAULT 'validated',
  approval_status varchar(40) NOT NULL DEFAULT 'product_approved',
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE booking.service_scheduling_policies (
  policy_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  service_type_id uuid NOT NULL,
  version int NOT NULL,
  duration_minutes int,
  buffer_before_minutes int NOT NULL DEFAULT 0,
  buffer_after_minutes int NOT NULL DEFAULT 0,
  capacity int NOT NULL DEFAULT 1,
  hold_ttl_minutes int,
  payment_timing varchar(24) NOT NULL DEFAULT 'prepayment',
  active boolean NOT NULL DEFAULT true,
  effective_from timestamptz,
  validation_status varchar(30) NOT NULL DEFAULT 'validated',
  approval_status varchar(40) NOT NULL DEFAULT 'product_approved',
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE notification.notifications (
  notification_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  channel varchar(30) NOT NULL,
  status varchar(30) NOT NULL,
  priority varchar(30) NOT NULL,
  type varchar(60) NOT NULL,
  title text NOT NULL,
  body text NOT NULL,
  payload jsonb,
  idempotency_key varchar(200) NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE consultation_commerce.user_wallets (
  wallet_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL UNIQUE,
  cash_minor bigint NOT NULL DEFAULT 0,
  compensatory_minor bigint NOT NULL DEFAULT 0,
  currency varchar(8) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz
);
CREATE TABLE consultation_commerce.wallet_ledger_entries (
  entry_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  wallet_id uuid NOT NULL,
  user_id uuid NOT NULL,
  balance_type varchar(20) NOT NULL,
  direction varchar(10) NOT NULL,
  amount_minor bigint NOT NULL,
  reason varchar(60) NOT NULL,
  reference_type varchar(40) NOT NULL,
  reference_id uuid,
  idempotency_key varchar(160) NOT NULL UNIQUE,
  policy_snapshot jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
`;

describeDb('booking payment/hold lifecycle on real PostgreSQL', () => {
  let db: DataSource;
  let bookings: BookingService;
  let payments: BookingPaymentService;
  let wallet: WalletService;
  let schemasCreated = false;

  const patient = randomUUID();
  const otherPatient = randomUUID();
  const provider = randomUUID();
  const caregiver = randomUUID();
  const patientProfile = randomUUID();
  const otherPatientProfile = randomUUID();
  const careConnection = randomUUID();
  const serviceTypeId = randomUUID();

  beforeAll(async () => {
    if (!database) return;
    db = new DataSource({
      type: 'postgres',
      host: process.env.YARA_TEST_PG_HOST || '127.0.0.1',
      port: Number(process.env.YARA_TEST_PG_PORT || 55432),
      username: process.env.YARA_TEST_PG_USER || 'postgres',
      password: process.env.YARA_TEST_PG_PASSWORD || '',
      database,
      entities: [UserWallet, WalletLedgerEntry],
      synchronize: false,
    });
    await db.initialize();
    const existing = await db.query(
      `SELECT 1 FROM information_schema.schemata WHERE schema_name = 'booking'`,
    );
    if (existing.length) {
      throw new Error('Refusing to overwrite an existing booking schema');
    }
    await db.query(SCHEMA_SQL);
    schemasCreated = true;
    await db.query(
      `INSERT INTO service_case.service_types (service_type_id, key)
       VALUES ($1, 'in_person_visit')`,
      [serviceTypeId],
    );

    const pricing = {
      buildSnapshot: jest.fn().mockResolvedValue({
        snapshot: {
          base_amount_minor: 100000,
          final_amount_minor: 100000,
          currency: 'IRR',
          commission_minor: 0,
          provider_share_minor: 100000,
        },
      }),
    };
    const scheduling = { activeSchedulingPolicy: jest.fn() };
    const rls = {
      withService: jest.fn().mockImplementation(async (_name, fn) =>
        fn({ query: jest.fn().mockResolvedValue([{ allowed: true, modality: 'in_person' }]) }),
      ),
    };
    bookings = new BookingService(
      db,
      pricing as never,
      scheduling as never,
      rls as never,
    );
    wallet = new WalletService();
    payments = new BookingPaymentService(
      db,
      bookings,
      wallet,
      { recordPromotionRedemption: jest.fn() } as never,
      { ensureCommission: jest.fn().mockResolvedValue({}) } as never,
    );
  }, 60000);

  afterAll(async () => {
    if (!db?.isInitialized) return;
    if (schemasCreated) {
      await db.query(
        `DROP SCHEMA IF EXISTS notification CASCADE;
         DROP SCHEMA IF EXISTS consultation_commerce CASCADE;
         DROP SCHEMA IF EXISTS service_case CASCADE;
         DROP SCHEMA IF EXISTS care_matching CASCADE;
         DROP SCHEMA IF EXISTS booking CASCADE;
         DROP SCHEMA IF EXISTS user_profiles CASCADE;
         DROP TABLE IF EXISTS public.connections;`,
      );
    }
    await db.destroy();
  }, 60000);

  beforeEach(async () => {
    if (!db) return;
    await db.query(
      `TRUNCATE booking.booking_refunds, booking.payment_transactions, booking.payment_intents,
        booking.booking_events, booking.bookings, booking.provider_locations,
        booking.schedule_discount_rules,
        booking.pro_benefit_policies, booking.service_scheduling_policies,
        service_case.pricing_configs, service_case.service_types,
        user_profiles.provider_service_authorizations,
        user_profiles.provider_service_requirements,
        user_profiles.provider_applications,
        user_profiles.doctors, user_profiles.pharmacists,
        care_matching.slot_reservations,
        care_matching.provider_availability_slots,
        care_matching.provider_availability_windows,
        care_matching.provider_operational_profiles,
        notification.notifications,
        consultation_commerce.wallet_ledger_entries,
        consultation_commerce.user_wallets,
        public.connections,
        user_profiles.patients RESTART IDENTITY CASCADE`,
    );
    await db.query(
      `INSERT INTO service_case.service_types (service_type_id, key)
       VALUES ($1, 'in_person_visit'), ('00000000-0000-0000-0000-000000000002', 'text_consultation')
       ON CONFLICT DO NOTHING`,
      [serviceTypeId],
    );
    await db.query(
      `INSERT INTO user_profiles.provider_applications
         (application_id, user_id, provider_type, eligibility_status)
       VALUES ('00000000-0000-0000-0000-000000000010', $1, 'doctor', 'active')`,
      [provider],
    );
    await db.query(
      `INSERT INTO user_profiles.provider_service_requirements
         (requirement_id, service_type_id, provider_type, consultation_mode,
          duration_minutes, version, status)
       VALUES ('00000000-0000-0000-0000-000000000011', $1, 'doctor', 'in_person', 30, 1, 'active')`,
      [serviceTypeId],
    );
    await db.query(
      `INSERT INTO user_profiles.provider_service_authorizations
         (authorization_id, user_id, application_id, service_type_id,
          requirement_version, status, expires_at)
       VALUES ('00000000-0000-0000-0000-000000000012', $1,
               '00000000-0000-0000-0000-000000000010', $2, 1, 'authorized',
               now() + interval '1 day')`,
      [provider, serviceTypeId],
    );
    await db.query(
      `INSERT INTO user_profiles.patients
         (patient_id, user_id, first_name, last_name)
       VALUES
         ($1, $2, 'Patient', 'One'),
         ($3, $4, 'Patient', 'Two')`,
      [patientProfile, patient, otherPatientProfile, otherPatient],
    );
    await db.query(
      `INSERT INTO public.connections
         (id, requester_person_id, acceptor_account_id, acceptor_person_id,
          target_person_id, connection_type, permissions, status)
       VALUES ($1, $2, $3, $3, $2, 'caregiver', 'BOOK_APPOINTMENTS', 'active')`,
      [careConnection, patientProfile, caregiver],
    );
    delete process.env.PAYMENT_GATEWAY_PROVIDER;
  }, 60000);

  afterEach(() => {
    jest.restoreAllMocks();
    delete process.env.PAYMENT_GATEWAY_PROVIDER;
  });

  async function seedSlot(options: { capacity?: number } = {}) {
    const slotId = randomUUID();
    const start = new Date(Date.now() + 86400000);
    const end = new Date(start.getTime() + 30 * 60000);
    await db.query(
      `INSERT INTO care_matching.provider_availability_slots
        (slot_id, provider_user_id, starts_at, ends_at, capacity_total, modality,
         service_type_key, location_id)
       VALUES ($1, $2, $3, $4, $5, 'in_person', 'in_person_visit', NULL)`,
      [slotId, provider, start, end, options.capacity ?? 1],
    );
    return { slotId, start, end };
  }

  async function createHold(slotId: string, user = patient) {
    return bookings.createHold({
      patientUserId: user,
      providerUserId: provider,
      slotId,
      serviceTypeKey: 'in_person_visit',
      idempotencyKey: `hold-${randomUUID()}`,
    });
  }

  async function createCircleHold(
    slotId: string,
    overrides: { patientUserId?: string; connectionId?: string } = {},
  ) {
    return bookings.createHold({
      actorUserId: caregiver,
      patientUserId: overrides.patientUserId ?? patient,
      providerUserId: provider,
      slotId,
      serviceTypeKey: 'in_person_visit',
      idempotencyKey: `circle-hold-${randomUUID()}`,
      subjectMode: 'circle',
      careCircleConnectionId: overrides.connectionId ?? careConnection,
    });
  }

  async function seedWallet(user = patient, cashMinor = 1000000) {
    await db.query(
      `INSERT INTO consultation_commerce.user_wallets
        (user_id, cash_minor, compensatory_minor, currency)
       VALUES ($1, $2, 0, 'IRR')`,
      [user, cashMinor],
    );
  }

  async function seedCapturedIntent(
    bookingId: string,
    user = patient,
    gateway = 'wallet',
  ) {
    const rows = await db.query(
      `INSERT INTO booking.payment_intents
        (booking_id, patient_user_id, gateway, payment_reference, amount_minor,
         currency, status, idempotency_key, policy_snapshot, verified_at)
       VALUES ($1, $2, $3, $4, 100000, 'IRR', 'CAPTURED', $5, '{}'::jsonb, now())
       RETURNING *`,
      [bookingId, user, gateway, `ref-${randomUUID()}`, `pay-${randomUUID()}`],
    );
    return rows[0];
  }

  async function seedPaymentIntent(
    bookingId: string,
    status: 'PENDING' | 'CAPTURED',
    user = patient,
  ) {
    const paymentReference = `ref-${randomUUID()}`;
    const authority = `auth-${randomUUID()}`;
    const rows = await db.query(
      `INSERT INTO booking.payment_intents
        (booking_id, patient_user_id, gateway, payment_reference, authority,
         amount_minor, currency, status, idempotency_key, policy_snapshot,
         verified_at)
       VALUES ($1, $2, 'sandbox', $3, $4, 100000, 'IRR', $5::varchar, $6, '{}'::jsonb,
               CASE WHEN $5::varchar = 'CAPTURED' THEN now() ELSE NULL END)
       RETURNING *`,
      [
        bookingId,
        user,
        paymentReference,
        authority,
        status,
        `pay-${randomUUID()}`,
      ],
    );
    return { ...rows[0], paymentReference, authority };
  }

  async function seedRefundedIntent(
    bookingId: string,
    user = patient,
    at = new Date(),
  ) {
    const rows = await db.query(
      `INSERT INTO booking.payment_intents
        (booking_id, patient_user_id, gateway, payment_reference, amount_minor,
         currency, status, idempotency_key, refunded_minor, verified_at,
         created_at, updated_at)
       VALUES ($1, $2, 'wallet', $3, 100000, 'IRR', 'REFUNDED', $4, 100000,
               $5, $5, $5)
       RETURNING *`,
      [bookingId, user, `refund-${randomUUID()}`, `pay-${randomUUID()}`, at],
    );
    return rows[0];
  }

  async function seedCompletedRefund(
    bookingId: string,
    intentId: string,
    amountMinor: number,
    status: 'SUCCEEDED' | 'PARTIAL' = 'SUCCEEDED',
    requestedBy = patient,
    at = new Date(),
  ) {
    const rows = await db.query(
      `INSERT INTO booking.booking_refunds
        (booking_id, intent_id, amount_minor, reason, idempotency_key,
         status, requested_by, completed_at, requested_at, created_at, updated_at)
       VALUES ($1, $2, $3, 'legacy completed refund', $4, $5, $6, $7, $7, $7, $7)
       RETURNING *`,
      [
        bookingId,
        intentId,
        amountMinor,
        `refund-${randomUUID()}`,
        status,
        requestedBy,
        at,
      ],
    );
    return rows[0];
  }

  async function bookingRow(bookingId: string) {
    const rows = await db.query(
      `SELECT * FROM booking.bookings WHERE booking_id = $1`,
      [bookingId],
    );
    return rows[0];
  }

  async function slotRow(slotId: string) {
    const rows = await db.query(
      `SELECT * FROM care_matching.provider_availability_slots WHERE slot_id = $1`,
      [slotId],
    );
    return rows[0];
  }

  async function reservationRow(bookingId: string) {
    const rows = await db.query(
      `SELECT r.* FROM care_matching.slot_reservations r
       JOIN booking.bookings b ON b.slot_reservation_id = r.reservation_id
       WHERE b.booking_id = $1`,
      [bookingId],
    );
    return rows[0];
  }

  it('links all care-chain references with one booking-id parameter', async () => {
    const { slotId } = await seedSlot();
    const held = await createHold(slotId);
    const careRequestId = randomUUID();
    const careAssignmentId = randomUUID();
    const serviceCaseId = randomUUID();

    await bookings.linkCareChain({
      bookingId: held.booking_id,
      careRequestId,
      careAssignmentId,
      serviceCaseId,
    });

    expect(await bookingRow(held.booking_id)).toMatchObject({
      care_request_id: careRequestId,
      care_assignment_id: careAssignmentId,
      service_case_id: serviceCaseId,
    });
  });

  it('returns current server-owned appointment presentation metadata', async () => {
    const { slotId, start, end } = await seedSlot();
    const held = await createHold(slotId);
    const doctorId = randomUUID();
    await db.query(
      `INSERT INTO user_profiles.doctors
        (doctor_id, user_id, first_name, last_name, profile_picture_url)
       VALUES ($1, $2, 'Doctor', 'One', 'https://example.test/doctor.png')`,
      [doctorId, provider],
    );
    await db.query(
      `UPDATE service_case.service_types SET name_fa = 'In-person test visit'
       WHERE key = 'in_person_visit'`,
    );
    await db.query(
      `INSERT INTO booking.provider_locations
        (provider_user_id, title, address)
       VALUES ($1, 'Test clinic', 'Test clinic address')`,
      [provider],
    );

    const view = await bookings.findById(held.booking_id, patient, 'patient');
    expect(view).toMatchObject({
      doctor_name: 'Doctor One',
      doctor_avatar_url: 'https://example.test/doctor.png',
      service_title: 'In-person test visit',
      patient_name: 'Patient One',
      clinic_name: 'Test clinic',
      location_address: 'Test clinic address',
      duration_minutes: 30,
    });
    expect(new Date(view.starts_at!).getTime()).toBe(start.getTime());
    expect(new Date(view.ends_at!).getTime()).toBe(end.getTime());

    await db.query(
      `INSERT INTO booking.provider_locations
        (provider_user_id, title, address)
       VALUES ($1, 'Second clinic', 'Second clinic address')`,
      [provider],
    );
    const ambiguous = await bookings.findById(held.booking_id, patient, 'patient');
    expect(ambiguous.clinic_name).toBeNull();
    expect(ambiguous.location_address).toBeNull();
  });

  it('uses slot timestamps first and snapshot timestamps only as legacy fallback', async () => {
    const { slotId, start, end } = await seedSlot();
    const held = await createHold(slotId);
    const legacyStart = new Date(start.getTime() - 2 * 60 * 60_000).toISOString();
    const legacyEnd = new Date(end.getTime() - 2 * 60 * 60_000).toISOString();
    const doctorId = randomUUID();
    await db.query(
      `INSERT INTO user_profiles.doctors
        (doctor_id, user_id, first_name, last_name)
       VALUES ($1, $2, 'Current', 'Doctor')`,
      [doctorId, provider],
    );
    await db.query(
      `UPDATE service_case.service_types SET name_fa = 'Current service'
       WHERE service_type_id = $1`,
      [serviceTypeId],
    );
    await db.query(
      `UPDATE booking.bookings SET pricing_snapshot = $2::jsonb
       WHERE booking_id = $1`,
      [
        held.booking_id,
        JSON.stringify({
          starts_at: legacyStart,
          ends_at: legacyEnd,
          duration_minutes: 45,
          doctor_name: 'Legacy Doctor',
          service_title: 'Legacy service',
          location_address: 'Legacy address',
        }),
      ],
    );

    const current = await bookings.findById(held.booking_id, patient, 'patient');
    expect(new Date(current.starts_at!).getTime()).toBe(start.getTime());
    expect(new Date(current.ends_at!).getTime()).toBe(end.getTime());
    expect(current.doctor_name).toBe('Current Doctor');
    expect(current.service_title).toBe('Current service');
    expect(current.location_address).toBeNull();

    await db.query(
      `UPDATE booking.bookings SET slot_id = NULL WHERE booking_id = $1`,
      [held.booking_id],
    );
    const legacy = await bookings.findById(held.booking_id, patient, 'patient');
    expect(legacy.starts_at).toBe(legacyStart);
    expect(legacy.ends_at).toBe(legacyEnd);
    expect(legacy.slot_starts_at).toBeNull();
    expect(legacy.duration_minutes).toBe(45);
    expect(legacy.doctor_name).toBe('Current Doctor');
    expect(legacy.service_title).toBe('Current service');
    expect(legacy.location_address).toBeNull();
  });

  it('does not restore snapshot timestamps when a linked slot row is missing', async () => {
    const { slotId } = await seedSlot();
    const held = await createHold(slotId);
    await db.query(
      `UPDATE booking.bookings
       SET pricing_snapshot = $2::jsonb
       WHERE booking_id = $1`,
      [
        held.booking_id,
        JSON.stringify({
          starts_at: '2020-01-01T10:00:00.000Z',
          ends_at: '2020-01-01T10:30:00.000Z',
          service_title: 'Snapshot service',
          service_modality: 'IN_PERSON',
        }),
      ],
    );
    await db.query(
      `DELETE FROM care_matching.provider_availability_slots WHERE slot_id = $1`,
      [slotId],
    );

    const view = await bookings.findById(held.booking_id, patient, 'patient');
    expect(view.slot_id).toBe(slotId);
    expect(view.starts_at).toBeNull();
    expect(view.ends_at).toBeNull();
    expect(view.slot_starts_at).toBeNull();
    expect(view.location_address).toBeNull();
    expect(view.slot_modality).toBeNull();
  });

  it('keeps circle subject, booker, and payer as distinct canonical user ids', async () => {
    const { slotId } = await seedSlot();
    const held = await createCircleHold(slotId);
    expect(held).toMatchObject({
      patient_user_id: patient,
      created_by_user_id: caregiver,
      payer_user_id: null,
      subject_mode: 'circle',
      care_circle_connection_id: careConnection,
    });

    await seedWallet(caregiver);
    await seedWallet(patient);
    await payments.payWithWallet({
      bookingId: held.booking_id,
      patientUserId: caregiver,
      idempotencyKey: `circle-pay-${randomUUID()}`,
    });

    const booking = await bookingRow(held.booking_id);
    expect(booking.patient_user_id).toBe(patient);
    expect(booking.created_by_user_id).toBe(caregiver);
    expect(booking.payer_user_id).toBe(caregiver);
    const intent = (await db.query(
      `SELECT patient_user_id FROM booking.payment_intents WHERE booking_id = $1`,
      [held.booking_id],
    ))[0];
    expect(intent.patient_user_id).toBe(caregiver);
    const balances = await db.query(
      `SELECT user_id, cash_minor FROM consultation_commerce.user_wallets
       WHERE user_id = ANY($1::uuid[])`,
      [[caregiver, patient]],
    );
    expect(
      Object.fromEntries(
        balances.map((row) => [row.user_id, Number(row.cash_minor)]),
      ),
    ).toEqual({ [caregiver]: 900000, [patient]: 1000000 });
  });

  it('rejects profile-id subjects and connections without an explicit booking grant', async () => {
    const { slotId } = await seedSlot();
    await expect(
      createCircleHold(slotId, { patientUserId: patientProfile }),
    ).rejects.toMatchObject({
      message: expect.stringContaining('CARE_CIRCLE_BOOKING_PERMISSION_REQUIRED'),
    });
    await db.query(
      `UPDATE public.connections SET permissions = 'view_profile'
       WHERE id = $1`,
      [careConnection],
    );
    await expect(createCircleHold(slotId)).rejects.toMatchObject({
      message: expect.stringContaining('CARE_CIRCLE_BOOKING_PERMISSION_REQUIRED'),
    });
    const bookingsAfterRejectedAttempts = await db.query(
      `SELECT count(*)::int AS n FROM booking.bookings`,
    );
    expect(bookingsAfterRejectedAttempts[0].n).toBe(0);
  });

  it('persists and returns an opaque local recipient ref without conflating it with the guardian user id', async () => {
    const { slotId } = await seedSlot();
    const held = await bookings.createHold({
      actorUserId: patient,
      patientUserId: patient,
      providerUserId: provider,
      slotId,
      serviceTypeKey: 'in_person_visit',
      idempotencyKey: `new-patient-${randomUUID()}`,
      subjectMode: 'new',
      newPatientDetails: {
        full_name: 'Local Patient',
        guardian_relationship: 'parent',
        legal_representation_acknowledged: true,
        client_recipient_ref: 'care-recipient-local-1',
      },
    });
    expect(held).toMatchObject({
      patient_user_id: patient,
      created_by_user_id: patient,
      subject_mode: 'new',
    });
    const fresh = await bookings.findById(held.booking_id, patient, 'patient');
    expect(fresh.new_patient_details).toMatchObject({
      full_name: 'Local Patient',
      client_recipient_ref: 'care-recipient-local-1',
    });
    const row = await bookingRow(held.booking_id);
    expect(row.new_patient_details.client_recipient_ref).toBe(
      'care-recipient-local-1',
    );
    expect(row.patient_user_id).toBe(patient);
  });

  it('rejects a base-only pricing snapshot instead of charging an undiscounted base', async () => {
    const { slotId } = await seedSlot();
    const held = await createHold(slotId);
    await db.query(
      `UPDATE booking.bookings
       SET pricing_snapshot = '{\"base_amount_minor\":100000,\"currency\":\"IRR\"}'::jsonb
       WHERE booking_id = $1`,
      [held.booking_id],
    );
    await seedWallet(patient);

    await expect(
      payments.payWithWallet({
        bookingId: held.booking_id,
        patientUserId: patient,
        idempotencyKey: `base-only-${randomUUID()}`,
      }),
    ).rejects.toMatchObject({ message: 'BOOKING_PRICING_AMOUNT_INVALID' });

    const intents = await db.query(
      `SELECT * FROM booking.payment_intents WHERE booking_id = $1`,
      [held.booking_id],
    );
    const balances = await db.query(
      `SELECT cash_minor FROM consultation_commerce.user_wallets WHERE user_id = $1`,
      [patient],
    );
    expect(intents).toHaveLength(0);
    expect(Number(balances[0].cash_minor)).toBe(1000000);
  });

  it('does not let another party replay or double-debit a captured payment', async () => {
    const { slotId } = await seedSlot();
    const held = await createCircleHold(slotId);
    await seedWallet(caregiver);
    await seedWallet(patient);
    await payments.payWithWallet({
      bookingId: held.booking_id,
      patientUserId: caregiver,
      idempotencyKey: `circle-original-${randomUUID()}`,
    });

    await expect(
      payments.payWithWallet({
        bookingId: held.booking_id,
        patientUserId: patient,
        idempotencyKey: `circle-other-payer-${randomUUID()}`,
      }),
    ).rejects.toMatchObject({
      message: expect.stringContaining('BOOKING_PAYMENT_ALREADY_EXISTS'),
    });
    const balances = await db.query(
      `SELECT user_id, cash_minor FROM consultation_commerce.user_wallets
       WHERE user_id = ANY($1::uuid[])`,
      [[caregiver, patient]],
    );
    expect(
      Object.fromEntries(
        balances.map((row) => [row.user_id, Number(row.cash_minor)]),
      ),
    ).toEqual({ [caregiver]: 900000, [patient]: 1000000 });
  });

  it('restricts patient refunds and idempotent replay to the recorded payer', async () => {
    const { slotId } = await seedSlot();
    const held = await createCircleHold(slotId);
    await seedWallet(caregiver);
    await seedWallet(patient);
    await payments.payWithWallet({
      bookingId: held.booking_id,
      patientUserId: caregiver,
      idempotencyKey: `circle-refund-pay-${randomUUID()}`,
    });
    const idempotencyKey = `circle-refund-${randomUUID()}`;
    const refunded = await payments.requestRefund({
      bookingId: held.booking_id,
      actorUserId: caregiver,
      actorRole: 'patient',
      amountMinor: 40000,
      reason: 'payer partial refund',
      idempotencyKey,
    });

    await expect(
      payments.requestRefund({
        bookingId: held.booking_id,
        actorUserId: patient,
        actorRole: 'patient',
        amountMinor: 40000,
        reason: 'subject tries to replay the payer refund',
        idempotencyKey,
      }),
    ).rejects.toMatchObject({ message: 'REFUND_NOT_OWNED' });
    await expect(
      payments.requestRefund({
        bookingId: held.booking_id,
        actorUserId: patient,
        actorRole: 'patient',
        amountMinor: 40000,
        reason: 'subject is not the payment payer',
        idempotencyKey: `circle-refund-${randomUUID()}`,
      }),
    ).rejects.toMatchObject({
      message: 'NO_CAPTURED_PAYMENT_TO_REFUND',
    });

    const replay = await payments.requestRefund({
      bookingId: held.booking_id,
      actorUserId: caregiver,
      actorRole: 'patient',
      amountMinor: 40000,
      reason: 'payer idempotent retry',
      idempotencyKey,
    });
    expect(replay).toMatchObject({
      refund_id: refunded.refund_id,
      status: refunded.status,
      replayed: true,
    });
    const balances = await db.query(
      `SELECT user_id, cash_minor FROM consultation_commerce.user_wallets
       WHERE user_id = ANY($1::uuid[])`,
      [[caregiver, patient]],
    );
    expect(
      Object.fromEntries(
        balances.map((row) => [row.user_id, Number(row.cash_minor)]),
      ),
    ).toEqual({ [caregiver]: 940000, [patient]: 1000000 });
  });

  it('scopes payment history to the recorded payer and rejects unrelated actors', async () => {
    const { slotId } = await seedSlot();
    const held = await createCircleHold(slotId);
    await seedWallet(caregiver);
    await payments.payWithWallet({
      bookingId: held.booking_id,
      patientUserId: caregiver,
      idempotencyKey: `history-payer-${randomUUID()}`,
    });
    const payerIntent = (await db.query(
      `SELECT * FROM booking.payment_intents
       WHERE booking_id = $1 AND patient_user_id = $2`,
      [held.booking_id, caregiver],
    ))[0];
    const otherIntent = await seedCapturedIntent(held.booking_id, patient);
    const payerRefund = randomUUID();
    const otherRefund = randomUUID();
    await db.query(
      `INSERT INTO booking.booking_refunds
        (refund_id, booking_id, intent_id, amount_minor, reason, idempotency_key,
         status, requested_by, completed_at)
       VALUES
        ($1, $5, $2, 1000, 'payer linked refund', $6, 'PARTIAL', $7, now()),
        ($3, $5, $4, 1000, 'other linked refund', $8, 'PARTIAL', $9, now())`,
      [
        payerRefund,
        payerIntent.intent_id,
        otherRefund,
        otherIntent.intent_id,
        held.booking_id,
        `history-refund-${randomUUID()}`,
        caregiver,
        `history-refund-${randomUUID()}`,
        patient,
      ],
    );

    const subjectView = await payments.listPaymentDetailsForBooking({
      bookingId: held.booking_id,
      actorUserId: patient,
      actorRole: 'patient',
    });
    expect(subjectView.intents.map((row) => row.intent_id)).toEqual([
      payerIntent.intent_id,
    ]);
    expect(subjectView.refunds.map((row) => row.refund_id)).toEqual([payerRefund]);

    await expect(
      payments.listPaymentDetailsForBooking({
        bookingId: held.booking_id,
        actorUserId: otherPatient,
        actorRole: 'patient',
      }),
    ).rejects.toMatchObject({ message: 'BOOKING_NOT_OWNED' });
    await expect(
      payments.listPaymentDetailsForBooking({
        bookingId: held.booking_id,
        actorUserId: provider,
        actorRole: 'doctor',
      }),
    ).rejects.toMatchObject({ message: 'BOOKING_NOT_OWNED' });
    await expect(
      payments.listPaymentDetailsForBooking({
        bookingId: held.booking_id,
        // Even a recorded payer loses financial-history access when the
        // authenticated role is provider rather than patient/caregiver.
        actorUserId: caregiver,
        actorRole: 'doctor',
      }),
    ).rejects.toMatchObject({ message: 'BOOKING_NOT_OWNED' });

    const adminView = await payments.listPaymentDetailsForBooking({
      bookingId: held.booking_id,
      actorUserId: otherPatient,
      actorRole: 'admin',
    });
    expect(adminView.intents).toHaveLength(2);
    expect(adminView.refunds).toHaveLength(2);
  });

  it('does not expose ambiguous legacy payers to a non-payer booking party', async () => {
    const { slotId } = await seedSlot();
    const held = await createCircleHold(slotId);
    const caregiverIntent = await seedCapturedIntent(
      held.booking_id,
      caregiver,
    );
    const otherIntent = await seedCapturedIntent(
      held.booking_id,
      otherPatient,
    );

    const caregiverView = await payments.listPaymentDetailsForBooking({
      bookingId: held.booking_id,
      actorUserId: caregiver,
      actorRole: 'caregiver',
    });
    expect(caregiverView.intents.map((row) => row.intent_id)).toEqual([
      caregiverIntent.intent_id,
    ]);

    // The patient is a booking participant, but is not either payer in this
    // ambiguous legacy data set. Returning both rows would leak the other
    // payer's reference; returning an empty receipt would be unsafe too.
    await expect(
      payments.listPaymentDetailsForBooking({
        bookingId: held.booking_id,
        actorUserId: patient,
        actorRole: 'patient',
      }),
    ).rejects.toMatchObject({ message: 'BOOKING_NOT_OWNED' });

    const adminView = await payments.listPaymentDetailsForBooking({
      bookingId: held.booking_id,
      actorUserId: otherPatient,
      actorRole: 'admin',
    });
    expect(adminView.intents.map((row) => row.intent_id)).toEqual(
      expect.arrayContaining([
        caregiverIntent.intent_id,
        otherIntent.intent_id,
      ]),
    );
  });

  it('rejects a unique legacy payer outside the booking party', async () => {
    const { slotId } = await seedSlot();
    const held = await createCircleHold(slotId);
    const outsideIntent = await seedCapturedIntent(
      held.booking_id,
      otherPatient,
    );

    for (const [actorUserId, actorRole] of [
      [patient, 'patient'],
      [caregiver, 'caregiver'],
    ] as const) {
      await expect(
        payments.listPaymentDetailsForBooking({
          bookingId: held.booking_id,
          actorUserId,
          actorRole,
        }),
      ).rejects.toMatchObject({ message: 'BOOKING_NOT_OWNED' });
    }

    const adminView = await payments.listPaymentDetailsForBooking({
      bookingId: held.booking_id,
      actorUserId: otherPatient,
      actorRole: 'admin',
    });
    expect(adminView.intents.map((row) => row.intent_id)).toEqual([
      outsideIntent.intent_id,
    ]);
  });

  it('rejects confirmation by an unrelated patient or provider without changing the booking', async () => {
    const { slotId } = await seedSlot();
    const held = await createHold(slotId);
    await expect(
      bookings.confirm({
        bookingId: held.booking_id,
        actorUserId: otherPatient,
        actorRole: 'patient',
      }),
    ).rejects.toMatchObject({ message: 'BOOKING_NOT_OWNED' });
    await expect(
      bookings.confirm({
        bookingId: held.booking_id,
        actorUserId: randomUUID(),
        actorRole: 'provider',
      }),
    ).rejects.toMatchObject({ message: 'BOOKING_NOT_OWNED' });
    expect(await bookingRow(held.booking_id)).toMatchObject({
      status: 'HELD',
      payer_user_id: null,
    });
  });

  it('does not invent a payer when a provider manually confirms a booking', async () => {
    const { slotId } = await seedSlot();
    const held = await createHold(slotId);
    await bookings.confirm({
      bookingId: held.booking_id,
      actorUserId: provider,
      actorRole: 'provider',
    });
    expect((await bookingRow(held.booking_id)).payer_user_id).toBeNull();
  });

  it('repairs the payer from a captured intent on an already confirmed booking', async () => {
    const { slotId } = await seedSlot();
    const held = await createHold(slotId);
    await bookings.confirm({
      bookingId: held.booking_id,
      actorUserId: provider,
      actorRole: 'provider',
    });
    await seedCapturedIntent(held.booking_id);
    await seedWallet();

    const replay = await payments.payWithWallet({
      bookingId: held.booking_id,
      patientUserId: patient,
      idempotencyKey: `confirmed-replay-${randomUUID()}`,
    });

    expect(replay).toMatchObject({
      status: 'CAPTURED',
      booking_status: 'CONFIRMED',
      replayed: true,
    });
    expect((await bookingRow(held.booking_id)).payer_user_id).toBe(patient);
  });

  it('only prices an approved service and filters availability by authorized modality', async () => {
    const service = await db.query(
      `SELECT service_type_id FROM service_case.service_types
       WHERE key = 'in_person_visit'`,
    );
    const serviceTypeId = service[0].service_type_id as string;
    await db.query(
      `INSERT INTO service_case.pricing_configs
        (service_type_id, version, amount_minor, currency, approval_status)
       VALUES ($1, 1, 100000, 'IRR', 'owner_frozen')`,
      [serviceTypeId],
    );
    const pricing = new PricingService(db);
    await expect(
      pricing.buildSnapshot({
        patientUserId: patient,
        providerUserId: provider,
        serviceTypeKey: 'in_person_visit',
      }),
    ).rejects.toMatchObject({ message: 'PRICING_NOT_CONFIGURED: no active approved pricing for this service' });

    await db.query(
      `UPDATE service_case.pricing_configs SET approval_status = 'product_approved'`,
    );
    const configured = await pricing.buildSnapshot({
      patientUserId: patient,
      providerUserId: provider,
      serviceTypeKey: 'in_person_visit',
    });
    expect(configured.snapshot.base_amount_minor).toBe(100000);
    expect(configured.snapshot.final_amount_minor).toBe(100000);

    const scheduling = new SchedulingService(db);
    await db.query(
      `INSERT INTO booking.service_scheduling_policies
        (service_type_id, version, duration_minutes, buffer_after_minutes, capacity,
         approval_status, validation_status)
       VALUES ($1, 1, 15, 5, 2, 'owner_frozen', 'validated')`,
      [serviceTypeId],
    );
    await db.query(
      `INSERT INTO care_matching.provider_availability_slots
        (provider_user_id, starts_at, ends_at, capacity_total,
         capacity_reserved, modality, service_type_key)
       VALUES ($1, now() + interval '1 day', now() + interval '1 day 30 minutes',
               2, 0, 'in_person', 'in_person_visit')`,
      [provider],
    );
    await db.query(
      `INSERT INTO care_matching.provider_availability_slots
        (provider_user_id, starts_at, ends_at, capacity_total,
         capacity_reserved, modality, service_type_key)
       VALUES ($1, now() + interval '2 days',
               now() + interval '2 days 30 minutes', 1, 0, 'in_person', 'text_consultation')`,
      [provider],
    );
    const slots = await scheduling.listAvailability({
      providerUserId: provider,
      serviceTypeKey: 'in_person_visit',
    });
    expect(slots).toHaveLength(1);
    expect(slots[0].modality).toBe('in_person');
    expect(slots[0].base_price_minor).toBe(100000);

    await db.query(
      `UPDATE service_case.service_types
       SET approval_status = 'rejected' WHERE service_type_id = $1`,
      [serviceTypeId],
    );
    await expect(
      scheduling.listAvailability({
        providerUserId: provider,
        serviceTypeKey: 'in_person_visit',
      }),
    ).resolves.toEqual([]);
  });

  it('applies persisted weekday discounts at the provider-local slot instant', async () => {
    const { slotId } = await seedSlot();
    await db.query(
      `UPDATE care_matching.provider_availability_slots
       SET starts_at = '2027-01-01T21:00:00.000Z',
           ends_at = '2027-01-01T21:30:00.000Z'
       WHERE slot_id = $1`,
      [slotId],
    );
    const service = await db.query(
      `SELECT service_type_id FROM service_case.service_types
       WHERE key = 'in_person_visit'`,
    );
    await db.query(
      `INSERT INTO service_case.pricing_configs
        (service_type_id, version, amount_minor, currency, approval_status)
       VALUES ($1, 1, 100000, 'IRR', 'product_approved')`,
      [service[0].service_type_id],
    );
    await db.query(
      `INSERT INTO booking.schedule_discount_rules
        (provider_user_id, rule_name, discount_type, value_bps,
         days_of_week, start_time, end_time)
       VALUES ($1, 'Saturday morning', 'PERCENTAGE', 1000,
               ARRAY[6], '00:00', '01:00')`,
      [provider],
    );
    const pricing = new PricingService(db);
    const input = {
      patientUserId: patient,
      providerUserId: provider,
      serviceTypeKey: 'in_person_visit',
      slotId,
      now: new Date('2026-12-30T00:00:00.000Z'),
    };
    const discounted = await pricing.buildSnapshot(input);
    expect(discounted.scheduleDiscountMinor).toBe(10000);
    expect(discounted.finalAmountMinor).toBe(90000);

    await db.query(
      `UPDATE booking.schedule_discount_rules SET days_of_week = ARRAY[0]`,
    );
    const notMatching = await pricing.buildSnapshot(input);
    expect(notMatching.scheduleDiscountMinor).toBe(0);
    expect(notMatching.finalAmountMinor).toBe(100000);
  });

  it('enforces provider ownership for discount rule writes', async () => {
    const policies = new PolicyService(db);
    const input = {
      providerUserId: provider,
      ruleName: 'Owner rule',
      discountType: 'PERCENTAGE' as const,
      valueBps: 1000,
      daysOfWeek: [6],
      actorUserId: provider,
      actorRole: 'doctor',
    };
    await expect(
      policies.createScheduleDiscountRule({
        ...input,
        providerUserId: otherPatient,
      }),
    ).rejects.toMatchObject({ message: 'DISCOUNT_RULE_PROVIDER_NOT_OWNED' });

    const created = await policies.createScheduleDiscountRule(input);
    expect(created.days_of_week).toEqual([6]);
    await expect(
      policies.toggleScheduleDiscountRule({
        ruleId: created.rule_id as string,
        active: false,
        actorUserId: otherPatient,
        actorRole: 'doctor',
      }),
    ).rejects.toMatchObject({ message: 'DISCOUNT_RULE_PROVIDER_NOT_OWNED' });
    await expect(
      policies.deleteScheduleDiscountRule({
        ruleId: created.rule_id as string,
        actorUserId: otherPatient,
        actorRole: 'doctor',
      }),
    ).rejects.toMatchObject({ message: 'DISCOUNT_RULE_PROVIDER_NOT_OWNED' });

    const toggled = await policies.toggleScheduleDiscountRule({
      ruleId: created.rule_id as string,
      active: false,
      actorUserId: 'admin-user',
      actorRole: 'admin',
    });
    expect(toggled.active).toBe(false);
    const persisted = await db.query(
      `SELECT active FROM booking.schedule_discount_rules WHERE rule_id = $1`,
      [created.rule_id],
    );
    expect(persisted[0].active).toBe(false);
  });

  it('rejects a slot assigned to a different service without reserving capacity', async () => {
    const { slotId } = await seedSlot();
    await db.query(
      `UPDATE care_matching.provider_availability_slots
       SET service_type_key = 'text_consultation' WHERE slot_id = $1`,
      [slotId],
    );

    await expect(createHold(slotId)).rejects.toMatchObject({
      message: 'SLOT_SERVICE_TYPE_MISMATCH',
    });
    expect(Number((await slotRow(slotId)).capacity_reserved)).toBe(0);
    expect(
      await db.query(
        `SELECT count(*)::int AS count FROM booking.bookings WHERE slot_id = $1`,
        [slotId],
      ),
    ).toEqual([{ count: 0 }]);
  });

  it('rejects an inactive explicit slot location', async () => {
    const { slotId } = await seedSlot();
    const location = await db.query(
      `INSERT INTO booking.provider_locations
        (provider_user_id, title, address, active)
       VALUES ($1, 'Inactive clinic', 'Inactive address', false)
       RETURNING location_id`,
      [provider],
    );
    await db.query(
      `UPDATE care_matching.provider_availability_slots
       SET location_id = $2 WHERE slot_id = $1`,
      [slotId, location[0].location_id],
    );

    await expect(createHold(slotId)).rejects.toMatchObject({
      message: 'SLOT_LOCATION_NOT_ACTIVE',
    });
    expect(Number((await slotRow(slotId)).capacity_reserved)).toBe(0);
  });

  it('requires an explicit active location when multiple clinics are available', async () => {
    const { slotId } = await seedSlot();
    const locations = await db.query(
      `INSERT INTO booking.provider_locations
        (provider_user_id, title, address)
       VALUES
        ($1, 'Clinic one', 'Address one'),
        ($1, 'Clinic two', 'Address two')
       RETURNING location_id`,
      [provider],
    );

    await expect(createHold(slotId)).rejects.toMatchObject({
      message: 'PROVIDER_LOCATION_REQUIRED',
    });
    await db.query(
      `UPDATE care_matching.provider_availability_slots
       SET location_id = $2 WHERE slot_id = $1`,
      [slotId, locations[0].location_id],
    );
    await expect(createHold(slotId)).resolves.toMatchObject({ status: 'HELD' });
  });

  it('does not recover an unpaid-looking booking from a fully refunded intent', async () => {
    const { slotId } = await seedSlot();
    const held = await createHold(slotId);
    const intent = await seedCapturedIntent(held.booking_id);
    await db.query(
      `UPDATE booking.payment_intents
       SET status = 'REFUNDED', refunded_minor = amount_minor
       WHERE intent_id = $1`,
      [intent.intent_id],
    );

    await expect(
      bookings.confirmAfterPayment({
        bookingId: held.booking_id,
        actorUserId: patient,
        actorRole: 'patient',
      }),
    ).rejects.toMatchObject({ message: 'PAYMENT_NOT_CAPTURED' });
    expect(await bookingRow(held.booking_id)).toMatchObject({
      status: 'HELD',
      payer_user_id: null,
    });
  });

  it('does not recover or retain capacity for an older capture superseded by a newer refund', async () => {
    const { slotId } = await seedSlot();
    const held = await createHold(slotId);
    const oldCapture = await seedCapturedIntent(held.booking_id);
    const oldTime = new Date(Date.now() - 2 * 60 * 60 * 1000);
    await db.query(
      `UPDATE booking.payment_intents
       SET created_at = $2, updated_at = $2, verified_at = $2
       WHERE intent_id = $1`,
      [oldCapture.intent_id, oldTime],
    );
    await seedRefundedIntent(held.booking_id, patient, new Date());
    await seedWallet();

    await expect(
      bookings.confirmAfterPayment({
        bookingId: held.booking_id,
        actorUserId: patient,
        actorRole: 'patient',
      }),
    ).rejects.toMatchObject({ message: 'PAYMENT_NOT_CAPTURED' });
    await expect(
      payments.payWithWallet({
        bookingId: held.booking_id,
        patientUserId: patient,
        idempotencyKey: `superseded-${randomUUID()}`,
      }),
    ).rejects.toMatchObject({ message: 'BOOKING_PAYMENT_ALREADY_REFUNDED' });

    const scheduling = new SchedulingService(db);
    await scheduling.listAvailability({ providerUserId: provider });
    expect(await slotRow(slotId)).toMatchObject({
      capacity_reserved: 0,
      status: 'AVAILABLE',
    });
  });

  it('keeps a newer capture active after an older refund', async () => {
    const { slotId } = await seedSlot();
    const held = await createHold(slotId);
    await seedRefundedIntent(
      held.booking_id,
      patient,
      new Date(Date.now() - 2 * 60 * 60 * 1000),
    );
    await seedCapturedIntent(held.booking_id);

    const confirmed = await bookings.confirmAfterPayment({
      bookingId: held.booking_id,
      actorUserId: patient,
      actorRole: 'patient',
    });
    expect(confirmed.status).toBe('CONFIRMED');
  });

  it('does not let another payer refund hide the captured payer', async () => {
    const { slotId } = await seedSlot();
    const held = await createHold(slotId);
    await seedCapturedIntent(held.booking_id, patient);
    await seedRefundedIntent(
      held.booking_id,
      otherPatient,
      new Date(Date.now() + 60 * 1000),
    );

    const confirmed = await bookings.confirmAfterPayment({
      bookingId: held.booking_id,
      actorUserId: patient,
      actorRole: 'patient',
    });
    expect(confirmed.status).toBe('CONFIRMED');
    expect((await bookingRow(held.booking_id)).payer_user_id).toBe(patient);
  });

  it('uses the captured payer for recovery and rejects a different caller', async () => {
    const { slotId } = await seedSlot();
    const held = await createCircleHold(slotId);
    await seedCapturedIntent(held.booking_id, caregiver);

    await expect(
      bookings.confirmAfterPayment({
        bookingId: held.booking_id,
        actorUserId: patient,
        actorRole: 'patient',
      }),
    ).rejects.toMatchObject({ message: 'PAYMENT_PAYER_MISMATCH' });
    expect(await bookingRow(held.booking_id)).toMatchObject({
      status: 'HELD',
      payer_user_id: null,
    });

    const confirmed = await bookings.confirmAfterPayment({
      bookingId: held.booking_id,
      actorUserId: caregiver,
      actorRole: 'patient',
    });
    expect(confirmed).toMatchObject({ status: 'CONFIRMED' });
    expect((await bookingRow(held.booking_id)).payer_user_id).toBe(caregiver);
  });

  it('keeps rescheduled booking capacity occupied on the new slot', async () => {
    const first = await seedSlot();
    const second = await seedSlot();
    const held = await createHold(first.slotId);
    await bookings.confirm({
      bookingId: held.booking_id,
      actorUserId: provider,
      actorRole: 'provider',
    });

    const rescheduled = await bookings.reschedule({
      bookingId: held.booking_id,
      newSlotId: second.slotId,
      actorUserId: provider,
      actorRole: 'provider',
      reason: 'provider moved appointment',
    });
    expect(rescheduled.status).toBe('RESCHEDULED');
    expect(Number((await slotRow(second.slotId)).capacity_reserved)).toBe(1);

    const scheduling = new SchedulingService(db);
    const available = await scheduling.listAvailability({
      providerUserId: provider,
      serviceTypeKey: 'in_person_visit',
    });
    expect(
      available.find((slot) => slot.slot_id === second.slotId)
        ?.remaining_capacity,
    ).toBe(0);
  });

  it('reconciles a captured payment for a rescheduled appointment without another checkout', async () => {
    const first = await seedSlot();
    const second = await seedSlot();
    const held = await createHold(first.slotId);
    await seedWallet();
    await bookings.confirm({
      bookingId: held.booking_id,
      actorUserId: provider,
      actorRole: 'provider',
    });
    const rescheduled = await bookings.reschedule({
      bookingId: held.booking_id,
      newSlotId: second.slotId,
      actorUserId: provider,
      actorRole: 'provider',
    });
    expect(rescheduled.status).toBe('RESCHEDULED');
    await seedCapturedIntent(held.booking_id);

    const replay = await payments.payWithWallet({
      bookingId: held.booking_id,
      patientUserId: patient,
      idempotencyKey: `rescheduled-replay-${randomUUID()}`,
    });

    expect(replay).toMatchObject({
      status: 'CAPTURED',
      booking_status: 'RESCHEDULED',
      confirmation_status: 'CONFIRMED',
      replayed: true,
    });
    expect((await bookingRow(held.booking_id)).status).toBe('RESCHEDULED');
  });

  it('rejects a reschedule to a slot with a different service modality', async () => {
    const first = await seedSlot();
    const second = await seedSlot();
    await db.query(
      `UPDATE care_matching.provider_availability_slots SET modality = 'online'
       WHERE slot_id = $1`,
      [second.slotId],
    );
    const held = await createHold(first.slotId);

    await expect(
      bookings.reschedule({
        bookingId: held.booking_id,
        newSlotId: second.slotId,
        actorUserId: patient,
        actorRole: 'patient',
      }),
    ).rejects.toMatchObject({ message: 'SLOT_SERVICE_MODALITY_MISMATCH' });
    expect((await bookingRow(held.booking_id)).slot_id).toBe(first.slotId);
    expect(Number((await slotRow(second.slotId)).capacity_reserved)).toBe(0);
  });

  it('uses the approved service scheduling policy for hold TTL', async () => {
    await db.query(
      `INSERT INTO booking.service_scheduling_policies
        (service_type_id, version, duration_minutes, hold_ttl_minutes,
         active, validation_status, approval_status)
       VALUES ($1, 1, 30, 7, true, 'validated', 'product_approved')`,
      [serviceTypeId],
    );
    const { slotId } = await seedSlot();
    const held = await createHold(slotId);
    const ttl = new Date(held.hold_expires_at!).getTime() - Date.now();
    expect(ttl).toBeGreaterThan(6 * 60 * 1000);
    expect(ttl).toBeLessThanOrEqual(7 * 60 * 1000 + 1000);
  });

  it('allows the circle booker to reschedule and cancel without changing the subject', async () => {
    const first = await seedSlot();
    const second = await seedSlot();
    const held = await createCircleHold(first.slotId);
    const rescheduled = await bookings.reschedule({
      bookingId: held.booking_id,
      newSlotId: second.slotId,
      actorUserId: caregiver,
      actorRole: 'patient',
      reason: 'booker changed appointment',
    });
    expect(rescheduled).toMatchObject({
      slot_id: second.slotId,
      patient_user_id: patient,
      status: 'HELD',
    });
    const cancelled = await bookings.cancel({
      bookingId: held.booking_id,
      actorUserId: caregiver,
      actorRole: 'patient',
      reason: 'booker cancelled',
    });
    expect(cancelled.status).toBe('CANCELLED');
    expect((await bookingRow(held.booking_id)).patient_user_id).toBe(patient);
  });

  it('creates a 10-minute hold and releases an unpaid expired hold for another patient', async () => {
    const { slotId } = await seedSlot();
    const held = await createHold(slotId);
    expect(held.status).toBe('HELD');
    const ttl = new Date(held.hold_expires_at!).getTime() - Date.now();
    expect(ttl).toBeGreaterThan(9 * 60 * 1000);
    expect(ttl).toBeLessThanOrEqual(10 * 60 * 1000 + 1000);
    expect((await slotRow(slotId)).capacity_reserved).toBe(1);

    await expect(createHold(slotId, otherPatient)).rejects.toMatchObject({
      message: 'SLOT_NOT_AVAILABLE',
    });

    await db.query(
      `UPDATE booking.bookings SET hold_expires_at = now() - interval '1 second'
       WHERE booking_id = $1`,
      [held.booking_id],
    );
    await db.query(
      `UPDATE care_matching.slot_reservations SET expires_at = now() - interval '1 second'
       WHERE reservation_id = $1`,
      [held.booking_id && (await reservationRow(held.booking_id)).reservation_id],
    );
    await expect(bookings.expireHolds()).resolves.toEqual({ expired: 1 });
    expect((await bookingRow(held.booking_id)).status).toBe('EXPIRED');
    expect((await reservationRow(held.booking_id)).status).toBe('RELEASED');
    expect((await slotRow(slotId)).capacity_reserved).toBe(0);
    await expect(createHold(slotId, otherPatient)).resolves.toMatchObject({
      status: 'HELD',
    });
  });

  it('confirms wallet payment atomically, clears the timer, and replays without another debit', async () => {
    const { slotId } = await seedSlot();
    const held = await createHold(slotId);
    await seedWallet();

    const paid = await payments.payWithWallet({
      bookingId: held.booking_id,
      patientUserId: patient,
      idempotencyKey: `wallet-${randomUUID()}`,
    });
    expect(paid).toMatchObject({ status: 'CAPTURED', booking_status: 'CONFIRMED' });
    const confirmed = await bookingRow(held.booking_id);
    expect(confirmed.status).toBe('CONFIRMED');
    expect(confirmed.hold_expires_at).toBeNull();
    expect(confirmed.confirmed_at).not.toBeNull();
    expect((await reservationRow(held.booking_id)).status).toBe('CONFIRMED');
    expect((await slotRow(slotId)).capacity_reserved).toBe(1);
    expect(Number((await db.query(
      `SELECT cash_minor FROM consultation_commerce.user_wallets WHERE user_id = $1`,
      [patient],
    ))[0].cash_minor)).toBe(900000);

    const replay = await payments.payWithWallet({
      bookingId: held.booking_id,
      patientUserId: patient,
      idempotencyKey: `wallet-${randomUUID()}`,
    });
    expect(replay).toMatchObject({
      payment_reference: paid.payment_reference,
      booking_status: 'CONFIRMED',
      replayed: true,
    });
    const balances = await db.query(
      `SELECT cash_minor FROM consultation_commerce.user_wallets WHERE user_id = $1`,
      [patient],
    );
    expect(Number(balances[0].cash_minor)).toBe(900000);
    await expect(bookings.expireHolds()).resolves.toEqual({ expired: 0 });
  });

  it('does not expire a captured hold and reconciles a captured wallet replay', async () => {
    const { slotId } = await seedSlot();
    const held = await createHold(slotId);
    await seedWallet();
    await seedCapturedIntent(held.booking_id);
    await db.query(
      `UPDATE booking.bookings SET hold_expires_at = now() - interval '1 second'
       WHERE booking_id = $1`,
      [held.booking_id],
    );

    await expect(bookings.expireHolds()).resolves.toEqual({ expired: 0 });
    expect((await bookingRow(held.booking_id)).status).toBe('HELD');

    const recovered = await payments.payWithWallet({
      bookingId: held.booking_id,
      patientUserId: patient,
      idempotencyKey: `replay-${randomUUID()}`,
    });
    expect(recovered).toMatchObject({
      status: 'CAPTURED',
      booking_status: 'CONFIRMED',
      replayed: true,
    });
    expect((await bookingRow(held.booking_id)).hold_expires_at).toBeNull();
  });

  it('recovers a captured payment on an expired booking only while capacity remains', async () => {
    const { slotId } = await seedSlot();
    const held = await createHold(slotId);
    await seedWallet();
    await seedCapturedIntent(held.booking_id);
    await db.query(
      `UPDATE booking.bookings
       SET status = 'EXPIRED', hold_expires_at = NULL WHERE booking_id = $1`,
      [held.booking_id],
    );
    await db.query(
      `UPDATE care_matching.slot_reservations SET status = 'RELEASED'
       WHERE reservation_id = $1`,
      [(await reservationRow(held.booking_id)).reservation_id],
    );
    await db.query(
      `UPDATE care_matching.provider_availability_slots SET capacity_reserved = 0
       WHERE slot_id = $1`,
      [slotId],
    );

    const recovered = await payments.payWithWallet({
      bookingId: held.booking_id,
      patientUserId: patient,
      idempotencyKey: `late-replay-${randomUUID()}`,
    });
    expect(recovered).toMatchObject({
      status: 'CAPTURED',
      booking_status: 'CONFIRMED',
      replayed: true,
    });
    expect((await bookingRow(held.booking_id)).status).toBe('CONFIRMED');
  });

  it('releases an unpaid hold after definitive gateway failure and returns server state', async () => {
    const { slotId } = await seedSlot();
    const held = await createHold(slotId);
    const intent = await seedPaymentIntent(held.booking_id, 'PENDING');
    process.env.PAYMENT_GATEWAY_PROVIDER = 'sandbox';
    jest.spyOn(SandboxBookingGateway.prototype, 'verifyCallback').mockResolvedValue({
      ok: true,
      errorCode: null,
    });
    jest.spyOn(SandboxBookingGateway.prototype, 'verify').mockResolvedValue({
      ok: false,
      transactionReference: null,
      errorCode: 'CARD_DECLINED',
    });

    const result = await payments.verifyPayment({
      bookingId: held.booking_id,
      paymentReference: intent.paymentReference,
      authority: intent.authority,
      signature: 'declined-callback',
    });
    expect(result).toMatchObject({ status: 'FAILED', booking_status: 'EXPIRED' });
    expect((await bookingRow(held.booking_id)).status).toBe('EXPIRED');
    expect((await reservationRow(held.booking_id)).status).toBe('RELEASED');
    expect((await slotRow(slotId)).capacity_reserved).toBe(0);
  });

  it('does not let a failed callback cancel or expire an already captured booking', async () => {
    const { slotId } = await seedSlot();
    const held = await createHold(slotId);
    const intent = await seedPaymentIntent(held.booking_id, 'CAPTURED');
    process.env.PAYMENT_GATEWAY_PROVIDER = 'sandbox';
    const callback = jest.spyOn(
      SandboxBookingGateway.prototype,
      'verifyCallback',
    );
    const verify = jest.spyOn(SandboxBookingGateway.prototype, 'verify');

    const result = await payments.verifyPayment({
      bookingId: held.booking_id,
      paymentReference: intent.paymentReference,
      authority: intent.authority,
      signature: 'late-failed-callback',
    });
    expect(result).toMatchObject({
      status: 'CAPTURED',
      booking_status: 'CONFIRMED',
      confirmation_status: 'CONFIRMED',
    });
    expect(callback).not.toHaveBeenCalled();
    expect(verify).not.toHaveBeenCalled();
    expect((await bookingRow(held.booking_id)).status).toBe('CONFIRMED');
  });

  it('does not run a late callback or change a fully refunded intent', async () => {
    const { slotId } = await seedSlot();
    const held = await createHold(slotId);
    await seedWallet();
    await payments.payWithWallet({
      bookingId: held.booking_id,
      patientUserId: patient,
      idempotencyKey: `refunded-callback-${randomUUID()}`,
    });
    await payments.requestRefund({
      bookingId: held.booking_id,
      actorUserId: patient,
      actorRole: 'patient',
      amountMinor: 100000,
      reason: 'full refund before late callback',
      idempotencyKey: `refunded-callback-refund-${randomUUID()}`,
    });
    const intent = (await db.query(
      `SELECT * FROM booking.payment_intents WHERE booking_id = $1`,
      [held.booking_id],
    ))[0];
    process.env.PAYMENT_GATEWAY_PROVIDER = 'sandbox';
    const callback = jest.spyOn(
      SandboxBookingGateway.prototype,
      'verifyCallback',
    );

    const result = await payments.verifyPayment({
      bookingId: held.booking_id,
      paymentReference: intent.payment_reference,
      signature: 'late-refunded-callback',
    });

    expect(result).toMatchObject({
      status: 'REFUNDED',
      booking_status: 'CONFIRMED',
      confirmation_status: 'CONFIRMED',
    });
    expect(callback).not.toHaveBeenCalled();
    expect((await db.query(
      `SELECT status FROM booking.payment_intents WHERE intent_id = $1`,
      [intent.intent_id],
    ))[0].status).toBe('REFUNDED');
  });

  it('keeps a late capture visible for reconciliation when another patient took the slot', async () => {
    const { slotId } = await seedSlot();
    const held = await createHold(slotId);
    await seedWallet();
    await db.query(
      `UPDATE booking.bookings SET hold_expires_at = now() - interval '1 second'
       WHERE booking_id = $1`,
      [held.booking_id],
    );
    await expect(bookings.expireHolds()).resolves.toEqual({ expired: 1 });
    const competingHold = await createHold(slotId, otherPatient);
    const intent = await seedPaymentIntent(held.booking_id, 'PENDING');
    process.env.PAYMENT_GATEWAY_PROVIDER = 'sandbox';
    jest.spyOn(SandboxBookingGateway.prototype, 'verifyCallback').mockResolvedValue({
      ok: true,
      errorCode: null,
    });
    jest.spyOn(SandboxBookingGateway.prototype, 'verify').mockResolvedValue({
      ok: true,
      transactionReference: `txn-${randomUUID()}`,
      errorCode: null,
    });

    const result = await payments.verifyPayment({
      bookingId: held.booking_id,
      paymentReference: intent.paymentReference,
      authority: intent.authority,
      signature: 'late-capture',
    });
    expect(result).toMatchObject({
      status: 'CAPTURED',
      booking_status: 'EXPIRED',
      confirmation_status: 'RECONCILIATION_REQUIRED',
    });
    expect((await bookingRow(held.booking_id)).status).toBe('EXPIRED');
    expect((await bookingRow(competingHold.booking_id)).status).toBe('HELD');
    expect((await db.query(
      `SELECT status FROM booking.payment_intents WHERE intent_id = $1`,
      [intent.intent_id],
    ))[0].status).toBe('CAPTURED');
    expect(Number((await db.query(
      `SELECT cash_minor FROM consultation_commerce.user_wallets WHERE user_id = $1`,
      [patient],
    ))[0].cash_minor)).toBe(1000000);
    await expect(bookings.expireHolds()).resolves.toEqual({ expired: 0 });
  });

  it('serializes concurrent wallet capture and hold expiry without a paid/expired outcome', async () => {
    for (let i = 0; i < 8; i += 1) {
      const racePatient = randomUUID();
      await seedWallet(racePatient, 1000000);
      const { slotId } = await seedSlot();
      const held = await createHold(slotId, racePatient);
      await db.query(
        `UPDATE booking.bookings SET hold_expires_at = now() - interval '1 second'
         WHERE booking_id = $1`,
        [held.booking_id],
      );
      const [payment, expiry] = await Promise.allSettled([
        payments.payWithWallet({
          bookingId: held.booking_id,
          patientUserId: racePatient,
          idempotencyKey: `race-${randomUUID()}`,
        }),
        bookings.expireHolds(),
      ]);
      const intents = await db.query(
        `SELECT status FROM booking.payment_intents WHERE booking_id = $1`,
        [held.booking_id],
      );
      const captured = intents.some((row) => row.status === 'CAPTURED');
      const finalBooking = await bookingRow(held.booking_id);
      if (captured) {
        expect(payment.status).toBe('fulfilled');
        expect(finalBooking.status).toBe('CONFIRMED');
        expect(expiry.status).toBe('fulfilled');
        expect(
          expiry.status === 'fulfilled' ? expiry.value.expired : -1,
        ).toBe(0);
        expect((await slotRow(slotId)).capacity_reserved).toBe(1);
      } else {
        expect(payment.status).toBe('rejected');
        expect(finalBooking.status).toBe('EXPIRED');
        expect(expiry.status).toBe('fulfilled');
        expect(
          expiry.status === 'fulfilled' ? expiry.value.expired : -1,
        ).toBe(1);
        expect((await slotRow(slotId)).capacity_reserved).toBe(0);
      }
    }
  });

  it('keeps paid capacity unavailable and restores only unpaid expired capacity in availability', async () => {
    const scheduling = new SchedulingService(db);
    const paidSlot = await seedSlot();
    const paidHold = await createHold(paidSlot.slotId);
    await seedCapturedIntent(paidHold.booking_id);
    await db.query(
      `UPDATE booking.bookings SET hold_expires_at = now() - interval '1 second'
       WHERE booking_id = $1`,
      [paidHold.booking_id],
    );

    const unpaidSlot = await seedSlot();
    const unpaidHold = await createHold(unpaidSlot.slotId, otherPatient);
    await db.query(
      `UPDATE booking.bookings SET hold_expires_at = now() - interval '1 second'
       WHERE booking_id = $1`,
      [unpaidHold.booking_id],
    );

    const available = await scheduling.listAvailability({
      providerUserId: provider,
      serviceTypeKey: 'in_person_visit',
    });
    expect(
      available.find((slot) => slot.slot_id === paidSlot.slotId)
        ?.remaining_capacity,
    ).toBe(0);
    expect(
      available.find((slot) => slot.slot_id === unpaidSlot.slotId)
        ?.remaining_capacity,
    ).toBe(1);
    expect((await bookingRow(paidHold.booking_id)).status).toBe('HELD');
    expect((await bookingRow(unpaidHold.booking_id)).status).toBe('EXPIRED');
  });

  it('leaves no capture or debit after insufficient wallet funds and releases an expired unpaid hold', async () => {
    const { slotId } = await seedSlot();
    const held = await createHold(slotId);
    await seedWallet(patient, 1000);

    await expect(
      payments.payWithWallet({
        bookingId: held.booking_id,
        patientUserId: patient,
        idempotencyKey: `poor-${randomUUID()}`,
      }),
    ).rejects.toMatchObject({ message: 'INSUFFICIENT_WALLET_BALANCE' });
    expect((await bookingRow(held.booking_id)).status).toBe('HELD');
    expect((await db.query(
      `SELECT count(*)::int AS n FROM booking.payment_intents WHERE booking_id = $1`,
      [held.booking_id],
    ))[0].n).toBe(0);
    expect(Number((await db.query(
      `SELECT cash_minor FROM consultation_commerce.user_wallets WHERE user_id = $1`,
      [patient],
    ))[0].cash_minor)).toBe(1000);

    await db.query(
      `UPDATE booking.bookings SET hold_expires_at = now() - interval '1 second'
       WHERE booking_id = $1`,
      [held.booking_id],
    );
    await expect(bookings.expireHolds()).resolves.toEqual({ expired: 1 });
    expect((await slotRow(slotId)).capacity_reserved).toBe(0);
  });

  it('does not cancel a captured booking and release capacity before refund', async () => {
    const { slotId } = await seedSlot();
    const held = await createHold(slotId);
    await seedWallet();
    await seedCapturedIntent(held.booking_id);
    await payments.payWithWallet({
      bookingId: held.booking_id,
      patientUserId: patient,
      idempotencyKey: `refund-guard-${randomUUID()}`,
    });
    expect((await bookingRow(held.booking_id)).status).toBe('CONFIRMED');

    await expect(
      bookings.cancel({
        bookingId: held.booking_id,
        actorUserId: patient,
        actorRole: 'patient',
        reason: 'attempt to bypass refund',
      }),
    ).rejects.toMatchObject({ message: 'BOOKING_PAYMENT_REQUIRES_REFUND' });

    expect((await bookingRow(held.booking_id)).status).toBe('CONFIRMED');
    expect((await slotRow(slotId)).capacity_reserved).toBe(1);
  });

  it('cancels an unpaid HELD booking and releases capacity', async () => {
    const { slotId } = await seedSlot();
    const held = await createHold(slotId);

    const cancelled = await bookings.cancel({
      bookingId: held.booking_id,
      actorUserId: patient,
      actorRole: 'patient',
      reason: 'patient cancelled unpaid hold',
    });

    expect(cancelled.status).toBe('CANCELLED');
    expect((await bookingRow(held.booking_id)).status).toBe('CANCELLED');
    expect(Number((await slotRow(slotId)).capacity_reserved)).toBe(0);
  });

  it('blocks cancellation after a partial refund until the remaining amount is refunded', async () => {
    const { slotId } = await seedSlot();
    const held = await createHold(slotId);
    await seedWallet();
    await payments.payWithWallet({
      bookingId: held.booking_id,
      patientUserId: patient,
      idempotencyKey: `partial-pay-${randomUUID()}`,
    });
    await payments.requestRefund({
      bookingId: held.booking_id,
      actorUserId: patient,
      actorRole: 'patient',
      amountMinor: 40000,
      reason: 'partial refund',
      idempotencyKey: `partial-refund-${randomUUID()}`,
    });

    const intent = (await db.query(
      `SELECT status, refunded_minor FROM booking.payment_intents WHERE booking_id = $1`,
      [held.booking_id],
    ))[0];
    expect(intent.status).toBe('PARTIALLY_REFUNDED');
    expect(Number(intent.refunded_minor)).toBe(40000);
    await expect(
      bookings.cancel({
        bookingId: held.booking_id,
        actorUserId: patient,
        actorRole: 'patient',
        reason: 'cannot bypass remaining refund',
      }),
    ).rejects.toMatchObject({ message: 'BOOKING_PAYMENT_REQUIRES_REFUND' });
    expect((await bookingRow(held.booking_id)).status).toBe('CONFIRMED');
    expect(Number((await slotRow(slotId)).capacity_reserved)).toBe(1);
  });

  it('allows cancellation after a full refund and releases capacity', async () => {
    const { slotId } = await seedSlot();
    const held = await createHold(slotId);
    await seedWallet();
    await payments.payWithWallet({
      bookingId: held.booking_id,
      patientUserId: patient,
      idempotencyKey: `full-pay-${randomUUID()}`,
    });
    await payments.requestRefund({
      bookingId: held.booking_id,
      actorUserId: patient,
      actorRole: 'patient',
      amountMinor: 100000,
      reason: 'full refund',
      idempotencyKey: `full-refund-${randomUUID()}`,
    });

    expect((await db.query(
      `SELECT status FROM booking.payment_intents WHERE booking_id = $1`,
      [held.booking_id],
    ))[0].status).toBe('REFUNDED');
    const cancelled = await bookings.cancel({
      bookingId: held.booking_id,
      actorUserId: patient,
      actorRole: 'patient',
      reason: 'full refund completed',
    });
    expect(cancelled.status).toBe('CANCELLED');
    expect(Number((await slotRow(slotId)).capacity_reserved)).toBe(0);
  });

  it('honors an independent full refund row without repairing the intent first', async () => {
    const { slotId } = await seedSlot();
    const held = await createHold(slotId);
    const intent = await seedCapturedIntent(held.booking_id);
    await seedCompletedRefund(
      held.booking_id,
      intent.intent_id,
      100000,
      'SUCCEEDED',
    );

    await expect(
      bookings.confirmAfterPayment({
        bookingId: held.booking_id,
        actorUserId: patient,
        actorRole: 'patient',
      }),
    ).rejects.toMatchObject({ message: 'PAYMENT_NOT_CAPTURED' });
    await expect(
      payments.payWithWallet({
        bookingId: held.booking_id,
        patientUserId: patient,
        idempotencyKey: `independent-refund-${randomUUID()}`,
      }),
    ).rejects.toMatchObject({ message: 'BOOKING_PAYMENT_ALREADY_REFUNDED' });

    const scheduling = new SchedulingService(db);
    await scheduling.listAvailability({ providerUserId: provider });
    expect(await slotRow(slotId)).toMatchObject({
      capacity_reserved: 0,
      status: 'AVAILABLE',
    });
  });

  it('uses the completed refund ledger for remaining value and over-refund guards', async () => {
    const { slotId } = await seedSlot();
    const held = await createHold(slotId);
    await seedWallet();
    await payments.payWithWallet({
      bookingId: held.booking_id,
      patientUserId: patient,
      idempotencyKey: `ledger-pay-${randomUUID()}`,
    });
    const intent = (await db.query(
      `SELECT * FROM booking.payment_intents WHERE booking_id = $1`,
      [held.booking_id],
    ))[0];
    await seedCompletedRefund(
      held.booking_id,
      intent.intent_id,
      40000,
      'PARTIAL',
    );

    await expect(
      payments.requestRefund({
        bookingId: held.booking_id,
        actorUserId: patient,
        actorRole: 'patient',
        amountMinor: 70000,
        reason: 'over refund from stale counter',
        idempotencyKey: `over-refund-${randomUUID()}`,
      }),
    ).rejects.toMatchObject({ message: 'REFUND_EXCEEDS_REMAINING_AMOUNT' });

    const refunded = await payments.requestRefund({
      bookingId: held.booking_id,
      actorUserId: patient,
      actorRole: 'patient',
      amountMinor: 60000,
      reason: 'remaining ledger refund',
      idempotencyKey: `remaining-refund-${randomUUID()}`,
    });
    expect(refunded).toMatchObject({ status: 'SUCCEEDED', replayed: false });
    const refundedIntent = (await db.query(
      `SELECT status, refunded_minor FROM booking.payment_intents WHERE intent_id = $1`,
      [intent.intent_id],
    ))[0];
    expect(refundedIntent.status).toBe('REFUNDED');
    expect(Number(refundedIntent.refunded_minor)).toBe(100000);
    expect(Number((await db.query(
      `SELECT cash_minor FROM consultation_commerce.user_wallets WHERE user_id = $1`,
      [patient],
    ))[0].cash_minor)).toBe(960000);
  });

  it('does not let another payer independent refund row hide a capture in SQL', async () => {
    const { slotId } = await seedSlot();
    const held = await createHold(slotId);
    await seedCapturedIntent(held.booking_id, patient);
    const otherIntent = await seedCapturedIntent(held.booking_id, otherPatient);
    await seedCompletedRefund(
      held.booking_id,
      otherIntent.intent_id,
      100000,
      'SUCCEEDED',
      otherPatient,
      new Date(Date.now() + 60000),
    );

    const confirmed = await bookings.confirmAfterPayment({
      bookingId: held.booking_id,
      actorUserId: patient,
      actorRole: 'patient',
    });
    expect(confirmed.status).toBe('CONFIRMED');
    expect((await bookingRow(held.booking_id)).payer_user_id).toBe(patient);
  });

  it('treats a same-payer refund at the same timestamp as refund-first in SQL', async () => {
    const { slotId } = await seedSlot();
    const held = await createHold(slotId);
    const capture = await seedCapturedIntent(held.booking_id);
    const tiedAt = new Date(Date.now() - 60000);
    await db.query(
      `UPDATE booking.payment_intents
       SET created_at = $2, updated_at = $2, verified_at = $2
       WHERE intent_id = $1`,
      [capture.intent_id, tiedAt],
    );
    await seedRefundedIntent(held.booking_id, patient, tiedAt);

    await expect(
      bookings.confirmAfterPayment({
        bookingId: held.booking_id,
        actorUserId: patient,
        actorRole: 'patient',
      }),
    ).rejects.toMatchObject({ message: 'PAYMENT_NOT_CAPTURED' });
  });

  it('migration expands status constraints without deleting newer lifecycle rows', async () => {
    const { slotId } = await seedSlot();
    const held = await createHold(slotId);
    const runner = db.createQueryRunner();
    await runner.connect();
    await runner.startTransaction();
    try {
      await runner.query(
        `ALTER TABLE booking.bookings DROP CONSTRAINT chk_bookings_status`,
      );
      await runner.query(
        `ALTER TABLE booking.bookings
         ADD CONSTRAINT chk_bookings_status CHECK (status IN
           ('HELD','CONFIRMED','IN_PROGRESS','COMPLETED','CANCELLED','EXPIRED','RESCHEDULED'))`,
      );
      const migration = new BookingPaymentLifecycleRecovery1799900002050();
      await migration.up(runner);
      await runner.query(
        `UPDATE booking.bookings SET status = 'PENDING_CONFIRMATION'
         WHERE booking_id = $1`,
        [held.booking_id],
      );
      await migration.down(runner);
      const rows = await runner.query(
        `SELECT status FROM booking.bookings WHERE booking_id = $1`,
        [held.booking_id],
      );
      expect(rows[0].status).toBe('PENDING_CONFIRMATION');
    } finally {
      await runner.rollbackTransaction();
      await runner.release();
    }
  });

  it('migration guards duplicate slot identities before adding the generation key', async () => {
    const start = new Date(Date.now() + 3 * 86400000);
    const end = new Date(start.getTime() + 30 * 60000);
    const firstSlot = randomUUID();
    const duplicateSlot = randomUUID();
    await db.query(
      `INSERT INTO care_matching.provider_availability_slots
        (slot_id, provider_user_id, starts_at, ends_at)
       VALUES ($1, $2, $3, $4), ($5, $2, $3, $4)`,
      [firstSlot, provider, start, end, duplicateSlot],
    );
    const engineeringService = randomUUID();
    const approvedService = randomUUID();
    await db.query(
      `INSERT INTO service_case.service_types
        (service_type_id, key, active, approval_status, validation_status)
       VALUES
        ($1, 'in_person', true, 'engineering_validated', 'validated'),
        ($2, 'doctor_consultation', true, 'product_approved', 'validated')`,
      [engineeringService, approvedService],
    );
    await db.query(
      `INSERT INTO service_case.pricing_configs
        (service_type_id, version, amount_minor, currency,
         active, approval_status, validation_status)
       VALUES ($1, 1, 1000, 'IRR', true, 'engineering_validated', 'validated')`,
      [engineeringService],
    );
    await db.query(
      `INSERT INTO booking.service_scheduling_policies
        (service_type_id, version, active, approval_status, validation_status)
       VALUES ($1, 1, true, 'engineering_validated', 'validated')`,
      [engineeringService],
    );
    const migration = new BookingSlotIdentityAndCatalogApprovalGuard1799900002051();
    const runner = { query: db.query.bind(db) } as never;

    await expect(migration.up(runner)).rejects.toMatchObject({
      message: expect.stringContaining('PROVIDER_SLOT_DUPLICATES_REQUIRE_REVIEW'),
    });
    await db.query(
      `DELETE FROM care_matching.provider_availability_slots WHERE slot_id = $1`,
      [duplicateSlot],
    );
    await migration.up(runner);
    const indexes = await db.query(
      `SELECT indexname FROM pg_indexes
       WHERE schemaname = 'care_matching'
         AND indexname = 'uq_provider_availability_slots_identity'`,
    );
    expect(indexes).toHaveLength(1);
    const catalogRows = await db.query(
      `SELECT service_type_id, active, approval_status, validation_status
       FROM service_case.service_types
       WHERE service_type_id = ANY($1::uuid[])`,
      [[engineeringService, approvedService]],
    );
    expect(catalogRows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          service_type_id: engineeringService,
          active: false,
          approval_status: 'awaiting_product_approval',
          validation_status: 'pending',
        }),
        expect.objectContaining({
          service_type_id: approvedService,
          active: true,
          approval_status: 'product_approved',
          validation_status: 'validated',
        }),
      ]),
    );
    const pricingRow = await db.query(
      `SELECT active, approval_status, validation_status
       FROM service_case.pricing_configs WHERE service_type_id = $1`,
      [engineeringService],
    );
    expect(pricingRow[0]).toMatchObject({
      active: false,
      approval_status: 'awaiting_product_approval',
      validation_status: 'pending',
    });
    const policyRow = await db.query(
      `SELECT active, approval_status, validation_status
       FROM booking.service_scheduling_policies WHERE service_type_id = $1`,
      [engineeringService],
    );
    expect(policyRow[0]).toMatchObject({
      active: false,
      approval_status: 'awaiting_product_approval',
      validation_status: 'pending',
    });
    await migration.down(runner);
  });

  it('migration preserves legacy weekday representations as integer arrays', async () => {
    const runner = db.createQueryRunner();
    await runner.connect();
    await runner.startTransaction();
    try {
      await runner.query(
        `ALTER TABLE booking.schedule_discount_rules
         ALTER COLUMN days_of_week TYPE text
         USING array_to_string(days_of_week, ',')`,
      );
      await runner.query(
        `INSERT INTO booking.schedule_discount_rules
          (rule_name, days_of_week)
         VALUES
          ('simple array', '6,0'),
          ('postgres array', '{2,4}'),
          ('all days', NULL)`,
      );
      const migration = new ScheduleDiscountWeekdayIdentity1799900002052();
      await migration.up(runner);
      const rows = await runner.query(
        `SELECT rule_name, days_of_week
         FROM booking.schedule_discount_rules
         ORDER BY rule_name`,
      );
      expect(rows).toEqual([
        { rule_name: 'all days', days_of_week: null },
        { rule_name: 'postgres array', days_of_week: [2, 4] },
        { rule_name: 'simple array', days_of_week: [6, 0] },
      ]);
      await migration.down(runner);
      const legacyRows = await runner.query(
        `SELECT days_of_week FROM booking.schedule_discount_rules
         WHERE rule_name = 'simple array'`,
      );
      expect(legacyRows[0].days_of_week).toBe('6,0');
    } finally {
      await runner.rollbackTransaction();
      await runner.release();
    }
  });
});
