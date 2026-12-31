import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';

const S = 'booking';

export const BOOKING_STATUSES = [
  'HELD',
  'PENDING_CONFIRMATION',
  'CONFIRMED',
  'IN_PROGRESS',
  'COMPLETED',
  'CANCELLED',
  'EXPIRED',
  'RESCHEDULED',
  'REJECTED',
  'NO_SHOW',
] as const;
export type BookingStatus = (typeof BOOKING_STATUSES)[number];

export const PAYMENT_INTENT_STATUSES = [
  'CREATED',
  'PENDING',
  'AUTHORIZED',
  'CAPTURED',
  'FAILED',
  'CANCELLED',
  'PARTIALLY_REFUNDED',
  'REFUNDED',
  'EXPIRED',
  'RECONCILIATION_REQUIRED',
] as const;
export type PaymentIntentStatus = (typeof PAYMENT_INTENT_STATUSES)[number];

export const BOOKING_REFUND_STATUSES = [
  'REQUESTED',
  'PENDING',
  'SUCCEEDED',
  'FAILED',
  'PARTIAL',
  'REJECTED',
  'RECONCILIATION_REQUIRED',
] as const;
export type BookingRefundStatus = (typeof BOOKING_REFUND_STATUSES)[number];

export const PAYOUT_STATUSES = [
  'PENDING',
  'ELIGIBLE',
  'PROCESSING',
  'PAID',
  'FAILED',
  'REVERSED',
  'ON_HOLD',
] as const;
export type PayoutStatus = (typeof PAYOUT_STATUSES)[number];

export const ATTENDANCE_EVENT_TYPES = [
  'PATIENT_JOINED',
  'PROVIDER_JOINED',
  'PATIENT_NO_SHOW',
  'PROVIDER_NO_SHOW',
  'PATIENT_DELAYED',
  'PROVIDER_DELAYED',
  'CONNECTION_INTERRUPTED',
  'CONNECTION_RECOVERED',
] as const;
export type AttendanceEventType = (typeof ATTENDANCE_EVENT_TYPES)[number];

/**
 * Booking aggregate. The booking lifecycle is INDEPENDENT from the payment
 * lifecycle and from the consultation (ServiceCase) lifecycle (§3.2).
 * A booking links to the Phase 3 chain (CareRequest -> CareAssignment ->
 * ServiceCase) but never replaces it.
 */
@Entity({ schema: S, name: 'bookings' })
@Index(
  'UQ_bookings_patient_idempotency',
  ['patient_user_id', 'idempotency_key'],
  {
    unique: true,
  },
)
@Index('IX_bookings_patient', ['patient_user_id', 'created_at'])
@Index('IX_bookings_provider', ['provider_user_id', 'status'])
@Index('IX_bookings_slot', ['slot_id'], { where: 'slot_id IS NOT NULL' })
@Index('IX_bookings_case', ['service_case_id'], {
  where: 'service_case_id IS NOT NULL',
})
@Check(
  'chk_bookings_status',
  `status IN ('HELD','PENDING_CONFIRMATION','CONFIRMED','IN_PROGRESS','COMPLETED','CANCELLED','EXPIRED','RESCHEDULED','REJECTED','NO_SHOW')`,
)
export class Booking {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  booking_id: string;

  @Column({ type: 'varchar', length: 40, unique: true })
  booking_number: string;

  @Column({ type: 'uuid' })
  patient_user_id: string;

  @Column({ type: 'uuid' })
  provider_user_id: string;

  @Column({ type: 'uuid', nullable: true })
  service_type_id: string | null;

  @Column({ type: 'varchar', length: 80, default: 'text_consultation' })
  service_type_key: string;

  @Column({ type: 'uuid', nullable: true })
  slot_id: string | null;

  @Column({ type: 'uuid', nullable: true })
  slot_reservation_id: string | null;

  @Column({ type: 'uuid', nullable: true })
  care_request_id: string | null;

  @Column({ type: 'uuid', nullable: true })
  care_assignment_id: string | null;

  @Column({ type: 'uuid', nullable: true })
  service_case_id: string | null;

  /** Authenticated booker, independent from the patient subject. */
  @Column({ type: 'uuid', nullable: true })
  created_by_user_id: string | null;

  /** Authenticated wallet payer, independent from the patient subject. */
  @Column({ type: 'uuid', nullable: true })
  payer_user_id: string | null;

  @Column({ type: 'varchar', length: 24, default: 'self' })
  subject_mode: 'self' | 'circle' | 'new';

  @Column({ type: 'uuid', nullable: true })
  care_circle_connection_id: string | null;

  @Column({ type: 'jsonb', nullable: true })
  new_patient_details: Record<string, unknown> | null;

  @Column({ type: 'varchar', length: 160, nullable: true })
  subject_display_name: string | null;

  @Column({ type: 'varchar', length: 24, default: 'HELD' })
  status: BookingStatus;

  @Column({ type: 'varchar', length: 128 })
  idempotency_key: string;

  /** Immutable pricing snapshot (base, pro benefit, promotion, final). */
  @Column({ type: 'jsonb', nullable: true })
  pricing_snapshot: Record<string, unknown> | null;

  @Column({ type: 'timestamptz', nullable: true })
  hold_expires_at: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  confirmed_at: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  started_at: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  completed_at: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  cancelled_at: Date | null;

  @Column({ type: 'text', nullable: true })
  cancellation_reason: string | null;

  @Column({ type: 'uuid', nullable: true })
  rescheduled_from_booking_id: string | null;

  @Column({ type: 'int', default: 1 })
  version: number;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;
}

/** Append-only booking history. Every transition writes one row. */
@Entity({ schema: S, name: 'booking_events' })
@Index('IX_booking_events_booking', ['booking_id', 'created_at'])
export class BookingEvent {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  event_id: string;

  @Column({ type: 'uuid' })
  booking_id: string;

  @Column({ type: 'varchar', length: 80 })
  event_type: string;

  @Column({ type: 'varchar', length: 24, nullable: true })
  from_status: string | null;

  @Column({ type: 'varchar', length: 24, nullable: true })
  to_status: string | null;

  @Column({ type: 'uuid', nullable: true })
  actor_user_id: string | null;

  @Column({ type: 'varchar', length: 24, nullable: true })
  actor_role: string | null;

  @Column({ type: 'varchar', length: 80, nullable: true })
  reason_code: string | null;

  @Column({ type: 'jsonb', default: () => "'{}'::jsonb" })
  metadata: Record<string, unknown>;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;
}

/** Provider schedule exceptions: holidays, leave, sudden unavailability. */
@Entity({ schema: S, name: 'schedule_exceptions' })
@Index(
  'UQ_schedule_exceptions_provider_date',
  ['provider_user_id', 'exception_date'],
  {
    unique: true,
  },
)
@Check(
  'CHK_schedule_exceptions_type',
  `exception_type IN ('HOLIDAY','LEAVE','UNAVAILABLE')`,
)
export class ScheduleException {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  exception_id: string;

  @Column({ type: 'uuid' })
  provider_user_id: string;

  @Column({ type: 'date' })
  exception_date: string;

  @Column({ type: 'varchar', length: 24, default: 'UNAVAILABLE' })
  exception_type: 'HOLIDAY' | 'LEAVE' | 'UNAVAILABLE';

  @Column({ type: 'text', nullable: true })
  reason: string | null;

  @Column({ type: 'uuid', nullable: true })
  created_by: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;
}

/**
 * Per-service scheduling policy (duration, buffers, capacity, hold TTL,
 * payment timing). Versioned; effective only when active + validated +
 * approved. No numeric default is invented in code.
 */
@Entity({ schema: S, name: 'service_scheduling_policies' })
@Index(
  'UQ_service_scheduling_policies_type_version',
  ['service_type_id', 'version'],
  {
    unique: true,
  },
)
@Index('UQ_service_scheduling_policies_one_active', ['service_type_id'], {
  unique: true,
  where: 'active = true',
})
@Check(
  'CHK_service_scheduling_duration',
  'duration_minutes IS NULL OR duration_minutes > 0',
)
@Check('CHK_service_scheduling_capacity', 'capacity >= 1')
@Check(
  'CHK_service_scheduling_hold_ttl',
  'hold_ttl_minutes IS NULL OR hold_ttl_minutes > 0',
)
@Check(
  'CHK_service_scheduling_payment_timing',
  `payment_timing IN ('prepayment','postpayment','deferred')`,
)
export class ServiceSchedulingPolicy {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  policy_id: string;

  @Column({ type: 'uuid' })
  service_type_id: string;

  @Column({ type: 'int' })
  version: number;

  @Column({ type: 'int', nullable: true })
  duration_minutes: number | null;

  @Column({ type: 'int', default: 0 })
  buffer_before_minutes: number;

  @Column({ type: 'int', default: 0 })
  buffer_after_minutes: number;

  @Column({ type: 'int', default: 1 })
  capacity: number;

  @Column({ type: 'int', nullable: true })
  hold_ttl_minutes: number | null;

  @Column({ type: 'varchar', length: 24, default: 'prepayment' })
  payment_timing: 'prepayment' | 'postpayment' | 'deferred';

  @Column({ type: 'boolean', default: false })
  active: boolean;

  @Column({ type: 'timestamptz', nullable: true })
  effective_from: Date | null;

  @Column({ type: 'varchar', length: 30, default: 'pending' })
  validation_status: string;

  @Column({ type: 'varchar', length: 40, default: 'awaiting_product_approval' })
  approval_status: string;

  @Column({ type: 'jsonb', default: () => "'{}'::jsonb" })
  config: Record<string, unknown>;

  @Column({ type: 'uuid', nullable: true })
  created_by: string | null;

  @Column({ type: 'uuid', nullable: true })
  approved_by: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;
}

/**
 * Booking-bound payment intent. Multi-attempt: each PSP attempt is a new
 * `payment_transactions` row; the intent carries the current status.
 */
@Entity({ schema: S, name: 'payment_intents' })
@Index(
  'UQ_payment_intents_idempotency',
  ['patient_user_id', 'idempotency_key'],
  {
    unique: true,
  },
)
@Index('IX_payment_intents_booking', ['booking_id'])
@Index('IX_payment_intents_patient', ['patient_user_id', 'created_at'])
@Index('UQ_payment_intents_callback_key', ['callback_idempotency_key'], {
  unique: true,
  where: 'callback_idempotency_key IS NOT NULL',
})
@Check('CHK_payment_intents_amount', 'amount_minor > 0')
@Check(
  'CHK_payment_intents_refunded',
  'refunded_minor >= 0 AND refunded_minor <= amount_minor',
)
@Check(
  'CHK_payment_intents_status',
  `status IN ('CREATED','PENDING','AUTHORIZED','CAPTURED','FAILED','CANCELLED','PARTIALLY_REFUNDED','REFUNDED','EXPIRED','RECONCILIATION_REQUIRED')`,
)
export class PaymentIntent {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  intent_id: string;

  @Column({ type: 'uuid' })
  booking_id: string;

  @Column({ type: 'uuid' })
  patient_user_id: string;

  @Column({ type: 'varchar', length: 50, default: 'unconfigured' })
  gateway: string;

  @Column({ type: 'varchar', length: 128, unique: true })
  payment_reference: string;

  @Column({ type: 'varchar', length: 128, nullable: true })
  authority: string | null;

  @Column({ type: 'bigint' })
  amount_minor: number;

  @Column({ type: 'varchar', length: 8, default: 'IRR' })
  currency: string;

  @Column({ type: 'varchar', length: 30, default: 'CREATED' })
  status: PaymentIntentStatus;

  @Column({ type: 'varchar', length: 128 })
  idempotency_key: string;

  @Column({ type: 'varchar', length: 128, nullable: true })
  transaction_reference: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  verified_at: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  failed_at: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  expired_at: Date | null;

  @Column({ type: 'bigint', default: 0 })
  refunded_minor: number;

  @Column({ type: 'varchar', length: 160, nullable: true })
  callback_idempotency_key: string | null;

  @Column({ type: 'varchar', length: 64, nullable: true })
  gateway_transaction_hash: string | null;

  @Column({ type: 'varchar', length: 200, nullable: true })
  last_error_code: string | null;

  @Column({ type: 'int', default: 0 })
  verification_attempts: number;

  @Column({ type: 'jsonb', nullable: true })
  policy_snapshot: Record<string, unknown> | null;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;
}

/** Append-only PSP attempt history per payment intent. */
@Entity({ schema: S, name: 'payment_transactions' })
@Index('UQ_payment_transactions_attempt', ['intent_id', 'attempt_no'], {
  unique: true,
})
@Index('UQ_payment_transactions_callback_key', ['idempotency_key'], {
  unique: true,
  where: 'idempotency_key IS NOT NULL',
})
@Index('IX_payment_transactions_intent', ['intent_id', 'attempt_no'])
@Check('CHK_payment_transactions_amount', 'amount_minor >= 0')
export class PaymentTransaction {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  transaction_id: string;

  @Column({ type: 'uuid' })
  intent_id: string;

  @Column({ type: 'int' })
  attempt_no: number;

  @Column({ type: 'varchar', length: 50 })
  gateway: string;

  @Column({ type: 'varchar', length: 128 })
  payment_reference: string;

  @Column({ type: 'varchar', length: 128, nullable: true })
  authority: string | null;

  @Column({ type: 'bigint' })
  amount_minor: number;

  @Column({ type: 'varchar', length: 8 })
  currency: string;

  @Column({ type: 'varchar', length: 30 })
  status: string;

  @Column({ type: 'varchar', length: 64, nullable: true })
  signature_hash: string | null;

  @Column({ type: 'varchar', length: 64, nullable: true })
  payload_hash: string | null;

  @Column({ type: 'varchar', length: 160, nullable: true })
  idempotency_key: string | null;

  @Column({ type: 'varchar', length: 128, nullable: true })
  transaction_reference: string | null;

  @Column({ type: 'varchar', length: 200, nullable: true })
  error_code: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  received_at: Date;

  @Column({ type: 'timestamptz', nullable: true })
  processed_at: Date | null;
}

/** Booking-bound refund lifecycle (full/partial, idempotent, retryable). */
@Entity({ schema: S, name: 'booking_refunds' })
@Index('UQ_booking_refunds_idempotency', ['booking_id', 'idempotency_key'], {
  unique: true,
})
@Index('IX_booking_refunds_booking', ['booking_id'])
@Check('CHK_booking_refunds_amount', 'amount_minor > 0')
@Check(
  'CHK_booking_refunds_status',
  `status IN ('REQUESTED','PENDING','SUCCEEDED','FAILED','PARTIAL','REJECTED','RECONCILIATION_REQUIRED')`,
)
export class BookingRefund {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  refund_id: string;

  @Column({ type: 'uuid' })
  booking_id: string;

  @Column({ type: 'uuid' })
  intent_id: string;

  @Column({ type: 'bigint' })
  amount_minor: number;

  @Column({ type: 'varchar', length: 200 })
  reason: string;

  @Column({ type: 'varchar', length: 128 })
  idempotency_key: string;

  @Column({ type: 'varchar', length: 30, default: 'REQUESTED' })
  status: BookingRefundStatus;

  @Column({ type: 'uuid', nullable: true })
  requested_by: string | null;

  @Column({ type: 'uuid', nullable: true })
  approved_by: string | null;

  @Column({ type: 'varchar', length: 128, nullable: true })
  transaction_reference: string | null;

  @Column({ type: 'varchar', length: 200, nullable: true })
  last_error_code: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  completed_at: Date | null;

  @Column({ type: 'jsonb', nullable: true })
  policy_snapshot: Record<string, unknown> | null;

  @Column({ type: 'timestamptz', default: () => 'now()' })
  requested_at: Date;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;
}

/** Platform commission snapshot per booking (integer minor units). */
@Entity({ schema: S, name: 'platform_commissions' })
@Index('UQ_platform_commissions_booking', ['booking_id'], { unique: true })
@Check(
  'CHK_platform_commissions_amounts',
  'amount_minor >= 0 AND provider_share_minor >= 0',
)
@Check(
  'CHK_platform_commissions_bps',
  'commission_bps >= 0 AND commission_bps <= 10000',
)
export class PlatformCommission {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  commission_id: string;

  @Column({ type: 'uuid', unique: true })
  booking_id: string;

  @Column({ type: 'uuid', nullable: true })
  intent_id: string | null;

  @Column({ type: 'uuid' })
  provider_user_id: string;

  @Column({ type: 'bigint' })
  amount_minor: number;

  @Column({ type: 'bigint' })
  provider_share_minor: number;

  @Column({ type: 'varchar', length: 8, default: 'IRR' })
  currency: string;

  @Column({ type: 'int', default: 0 })
  commission_bps: number;

  @Column({ type: 'boolean', default: true })
  share_decision_pending: boolean;

  @Column({ type: 'jsonb', default: () => "'{}'::jsonb" })
  rule_snapshot: Record<string, unknown>;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;
}

/** Provider payout lifecycle (manual bank transfer, reconciled). */
@Entity({ schema: S, name: 'provider_payouts' })
@Index('IX_provider_payouts_provider', ['provider_user_id', 'status'])
@Index('IX_provider_payouts_booking', ['booking_id'])
@Check('CHK_provider_payouts_amount', 'amount_minor >= 0')
@Check(
  'CHK_provider_payouts_status',
  `status IN ('PENDING','ELIGIBLE','PROCESSING','PAID','FAILED','REVERSED','ON_HOLD')`,
)
export class ProviderPayout {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  payout_id: string;

  @Column({ type: 'uuid' })
  booking_id: string;

  @Column({ type: 'uuid' })
  provider_user_id: string;

  @Column({ type: 'uuid', nullable: true })
  earning_id: string | null;

  @Column({ type: 'bigint' })
  amount_minor: number;

  @Column({ type: 'varchar', length: 8, default: 'IRR' })
  currency: string;

  @Column({ type: 'varchar', length: 24, default: 'PENDING' })
  status: PayoutStatus;

  @Column({ type: 'varchar', length: 128, unique: true })
  idempotency_key: string;

  @Column({ type: 'varchar', length: 200, nullable: true })
  hold_reason: string | null;

  @Column({ type: 'varchar', length: 160, nullable: true })
  payment_reference: string | null;

  @Column({ type: 'uuid', nullable: true })
  confirmed_by: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  confirmed_at: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  paid_at: Date | null;

  @Column({ type: 'jsonb', nullable: true })
  policy_snapshot: Record<string, unknown> | null;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;
}

/** Promotion codes (inactive until approved; validated server-side). */
@Entity({ schema: S, name: 'promotions' })
@Check('CHK_promotions_type', `promotion_type IN ('PERCENTAGE','FIXED_AMOUNT')`)
@Check(
  'CHK_promotions_value',
  `(promotion_type = 'PERCENTAGE' AND value_bps IS NOT NULL AND value_bps > 0 AND value_bps <= 10000) OR (promotion_type = 'FIXED_AMOUNT' AND amount_minor IS NOT NULL AND amount_minor > 0)`,
)
@Check(
  'CHK_promotions_uses',
  'used_count >= 0 AND (max_uses IS NULL OR used_count <= max_uses)',
)
export class Promotion {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  promotion_id: string;

  @Column({ type: 'varchar', length: 40, unique: true })
  code: string;

  @Column({ type: 'varchar', length: 24, default: 'PERCENTAGE' })
  promotion_type: 'PERCENTAGE' | 'FIXED_AMOUNT';

  @Column({ type: 'int', nullable: true })
  value_bps: number | null;

  @Column({ type: 'bigint', nullable: true })
  amount_minor: number | null;

  @Column({ type: 'int', nullable: true })
  max_uses: number | null;

  @Column({ type: 'int', default: 0 })
  used_count: number;

  @Column({ type: 'timestamptz', nullable: true })
  starts_at: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  ends_at: Date | null;

  @Column({ type: 'boolean', default: false })
  active: boolean;

  @Column({ type: 'varchar', length: 40, default: 'awaiting_product_approval' })
  approval_status: string;

  @Column({ type: 'uuid', nullable: true })
  created_by: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;
}

/** Detailed redemption & tracking history for promotion codes. */
@Entity({ schema: S, name: 'promotion_redemptions' })
@Index('IX_promotion_redemptions_promo_id', ['promotion_id'])
@Index('IX_promotion_redemptions_code', ['promotion_code'])
@Index('IX_promotion_redemptions_patient', ['patient_user_id'])
@Index('IX_promotion_redemptions_booking', ['booking_id'])
export class PromotionRedemption {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  redemption_id: string;

  @Column({ type: 'uuid', nullable: true })
  promotion_id: string | null;

  @Column({ type: 'varchar', length: 40 })
  promotion_code: string;

  @Column({ type: 'uuid' })
  patient_user_id: string;

  @Column({ type: 'varchar', length: 120, nullable: true })
  patient_name: string | null;

  @Column({ type: 'varchar', length: 30, nullable: true })
  patient_phone: string | null;

  @Column({ type: 'uuid', nullable: true })
  provider_user_id: string | null;

  @Column({ type: 'varchar', length: 120, nullable: true })
  provider_name: string | null;

  @Column({ type: 'uuid', nullable: true })
  booking_id: string | null;

  @Column({ type: 'varchar', length: 50, nullable: true })
  booking_number: string | null;

  @Column({ type: 'uuid', nullable: true })
  service_case_id: string | null;

  @Column({ type: 'varchar', length: 80, nullable: true })
  service_type_key: string | null;

  @Column({ type: 'bigint', default: 0 })
  base_amount_minor: number;

  @Column({ type: 'bigint', default: 0 })
  discount_amount_minor: number;

  @Column({ type: 'bigint', default: 0 })
  final_amount_minor: number;

  @Column({ type: 'varchar', length: 24, default: 'CONFIRMED' })
  status: 'CONFIRMED' | 'CANCELLED' | 'REFUNDED';

  @Column({ type: 'timestamptz', default: () => 'now()' })
  redeemed_at: Date;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;
}

/** Pro discount benefit policy (disabled until approved). */
@Entity({ schema: S, name: 'pro_benefit_policies' })
@Index('UQ_pro_benefit_policies_version', ['version'], { unique: true })
@Index('UQ_pro_benefit_policies_one_active', ['active'], {
  unique: true,
  where: 'active = true',
})
@Check(
  'CHK_pro_benefit_discount',
  'discount_bps >= 0 AND discount_bps <= 10000',
)
@Check(
  'CHK_pro_benefit_stacking',
  `stacking IN ('none','pro_first','promotion_first')`,
)
export class ProBenefitPolicy {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  policy_id: string;

  @Column({ type: 'int' })
  version: number;

  @Column({ type: 'int', default: 0 })
  discount_bps: number;

  @Column({ type: 'varchar', length: 24, default: 'none' })
  stacking: 'none' | 'pro_first' | 'promotion_first';

  @Column({ type: 'boolean', default: false })
  enabled: boolean;

  @Column({ type: 'boolean', default: false })
  active: boolean;

  @Column({ type: 'timestamptz', nullable: true })
  effective_from: Date | null;

  @Column({ type: 'varchar', length: 30, default: 'pending' })
  validation_status: string;

  @Column({ type: 'varchar', length: 40, default: 'awaiting_product_approval' })
  approval_status: string;

  @Column({ type: 'jsonb', default: () => "'{}'::jsonb" })
  config: Record<string, unknown>;

  @Column({ type: 'uuid', nullable: true })
  created_by: string | null;

  @Column({ type: 'uuid', nullable: true })
  approved_by: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;
}

/**
 * Cancellation / rescheduling policy. Until approved, the absence-of-charge
 * default applies (fee 0, full refund) and is flagged decision_pending.
 */
@Entity({ schema: S, name: 'cancellation_policies' })
@Index('UQ_cancellation_policies_version', ['version'], { unique: true })
@Index('UQ_cancellation_policies_one_active', ['active'], {
  unique: true,
  where: 'active = true',
})
@Check(
  'CHK_cancellation_fee',
  'cancellation_fee_minor IS NULL OR cancellation_fee_minor >= 0',
)
@Check(
  'CHK_cancellation_refund_mode',
  `refund_mode IN ('full','partial','none')`,
)
export class CancellationPolicy {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  policy_id: string;

  @Column({ type: 'int' })
  version: number;

  @Column({ type: 'int', nullable: true })
  free_cancellation_until_minutes: number | null;

  @Column({ type: 'bigint', nullable: true })
  cancellation_fee_minor: number | null;

  @Column({ type: 'varchar', length: 24, default: 'full' })
  refund_mode: 'full' | 'partial' | 'none';

  @Column({ type: 'boolean', default: true })
  reschedule_allowed: boolean;

  @Column({ type: 'int', nullable: true })
  reschedule_until_minutes: number | null;

  @Column({ type: 'boolean', default: false })
  active: boolean;

  @Column({ type: 'timestamptz', nullable: true })
  effective_from: Date | null;

  @Column({ type: 'varchar', length: 30, default: 'pending' })
  validation_status: string;

  @Column({ type: 'varchar', length: 40, default: 'awaiting_product_approval' })
  approval_status: string;

  @Column({ type: 'jsonb', default: () => "'{}'::jsonb" })
  config: Record<string, unknown>;

  @Column({ type: 'uuid', nullable: true })
  created_by: string | null;

  @Column({ type: 'uuid', nullable: true })
  approved_by: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;
}

/** Payout timing/mode policy (mirrors the lifecycle settlement calendar). */
@Entity({ schema: S, name: 'payout_policies' })
@Index('UQ_payout_policies_version', ['version'], { unique: true })
@Index('UQ_payout_policies_one_active', ['active'], {
  unique: true,
  where: 'active = true',
})
@Check('CHK_payout_mode', `mode IN ('manual_bank_transfer','automatic')`)
export class PayoutPolicy {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  policy_id: string;

  @Column({ type: 'int' })
  version: number;

  @Column({ type: 'varchar', length: 24, default: 'manual_bank_transfer' })
  mode: 'manual_bank_transfer' | 'automatic';

  @Column({ type: 'int', array: true, default: () => "'{14,28}'" })
  settlement_calendar_days: number[];

  @Column({ type: 'int', default: 72 })
  appeal_window_hours: number;

  @Column({ type: 'boolean', default: false })
  active: boolean;

  @Column({ type: 'timestamptz', nullable: true })
  effective_from: Date | null;

  @Column({ type: 'varchar', length: 30, default: 'pending' })
  validation_status: string;

  @Column({ type: 'varchar', length: 40, default: 'awaiting_product_approval' })
  approval_status: string;

  @Column({ type: 'jsonb', default: () => "'{}'::jsonb" })
  config: Record<string, unknown>;

  @Column({ type: 'uuid', nullable: true })
  created_by: string | null;

  @Column({ type: 'uuid', nullable: true })
  approved_by: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;
}

/**
 * Attendance records (no-show / delay / connection recovery). Append-only;
 * recording an event never auto-charges or auto-cancels (§11).
 */
@Entity({ schema: S, name: 'attendance_events' })
@Index('IX_attendance_events_booking', ['booking_id', 'created_at'])
@Check(
  'CHK_attendance_event_type',
  `event_type IN ('PATIENT_JOINED','PROVIDER_JOINED','PATIENT_NO_SHOW','PROVIDER_NO_SHOW','PATIENT_DELAYED','PROVIDER_DELAYED','CONNECTION_INTERRUPTED','CONNECTION_RECOVERED')`,
)
export class AttendanceEvent {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  attendance_id: string;

  @Column({ type: 'uuid' })
  booking_id: string;

  @Column({ type: 'varchar', length: 24 })
  event_type: AttendanceEventType;

  @Column({ type: 'uuid', nullable: true })
  actor_user_id: string | null;

  @Column({ type: 'varchar', length: 24, nullable: true })
  actor_role: string | null;

  @Column({ type: 'text', nullable: true })
  note: string | null;

  @Column({ type: 'jsonb', default: () => "'{}'::jsonb" })
  metadata: Record<string, unknown>;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;
}

/**
 * Daily schedule overrides: date-specific custom shifts or closed dates,
 * taking precedence over weekly recurring windows.
 */
@Entity({ schema: S, name: 'daily_schedule_overrides' })
@Index(
  'UQ_daily_schedule_overrides_provider_date',
  ['provider_user_id', 'override_date'],
  {
    unique: true,
  },
)
export class DailyScheduleOverride {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  override_id: string;

  @Column({ type: 'uuid' })
  provider_user_id: string;

  @Column({ type: 'date' })
  override_date: string;

  /** Array of shifts for this day: [{ start_minute, end_minute, modality?, breaks? }] */
  @Column({ type: 'jsonb', default: () => "'[]'::jsonb" })
  shifts: Array<{
    start_minute: number;
    end_minute: number;
    modality?: string;
    breaks?: Array<{
      start_minute: number;
      end_minute: number;
      reason?: string;
    }>;
  }>;

  @Column({ type: 'boolean', default: false })
  is_closed: boolean;

  @Column({ type: 'text', nullable: true })
  reason: string | null;

  @Column({ type: 'uuid', nullable: true })
  created_by: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;
}

/**
 * Schedule break intervals inside shifts (e.g. lunch break, team meeting).
 * Can be recurring per weekday (0..6) or date-specific.
 */
@Entity({ schema: S, name: 'schedule_breaks' })
@Index('IX_schedule_breaks_provider', ['provider_user_id', 'active'])
export class ScheduleBreak {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  break_id: string;

  @Column({ type: 'uuid' })
  provider_user_id: string;

  @Column({ type: 'int', nullable: true })
  weekday: number | null;

  @Column({ type: 'date', nullable: true })
  break_date: string | null;

  @Column({ type: 'int' })
  start_minute: number;

  @Column({ type: 'int' })
  end_minute: number;

  @Column({ type: 'varchar', length: 120, nullable: true })
  reason: string | null;

  @Column({ type: 'boolean', default: true })
  active: boolean;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;
}

/**
 * Waitlist entries: patients waiting for capacity to open up on full days/slots.
 */
@Entity({ schema: S, name: 'waitlist_entries' })
@Index('IX_waitlist_provider_status', ['provider_user_id', 'status'])
@Index('IX_waitlist_patient', ['patient_user_id', 'status'])
export class WaitlistEntry {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  waitlist_id: string;

  @Column({ type: 'uuid' })
  patient_user_id: string;

  @Column({ type: 'uuid' })
  provider_user_id: string;

  @Column({ type: 'varchar', length: 80, default: 'text_consultation' })
  service_type_key: string;

  @Column({ type: 'uuid', nullable: true })
  location_id: string | null;

  @Column({ type: 'date' })
  preferred_date_from: string;

  @Column({ type: 'date' })
  preferred_date_to: string;

  @Column({ type: 'varchar', length: 24, default: 'any' })
  preferred_time_of_day: 'morning' | 'afternoon' | 'evening' | 'any';

  @Column({ type: 'varchar', length: 24, default: 'ACTIVE' })
  status: 'ACTIVE' | 'OFFERED' | 'CLAIMED' | 'EXPIRED' | 'CANCELLED';

  @Column({ type: 'uuid', nullable: true })
  offered_slot_id: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  offer_expires_at: Date | null;

  @Column({ type: 'text', nullable: true })
  notes: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;
}

/**
 * Secretary & staff delegation connecting assistants/secretaries to doctors.
 */
@Entity({ schema: S, name: 'staff_delegations' })
@Index(
  'UQ_staff_delegations_provider_staff',
  ['provider_user_id', 'staff_user_id'],
  {
    unique: true,
  },
)
export class StaffDelegation {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  delegation_id: string;

  @Column({ type: 'uuid' })
  provider_user_id: string;

  @Column({ type: 'uuid' })
  staff_user_id: string;

  @Column({ type: 'varchar', length: 24, default: 'secretary' })
  role: 'secretary' | 'assistant' | 'clinic_manager';

  @Column({ type: 'text', array: true, default: () => "'{view_calendar,manage_appointments}'" })
  permissions: string[];

  @Column({ type: 'boolean', default: true })
  active: boolean;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;
}

/**
 * Provider practice locations (clinics, hospitals, private offices).
 */
@Entity({ schema: S, name: 'provider_locations' })
@Index('IX_provider_locations_provider', ['provider_user_id', 'active'])
export class ProviderLocation {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  location_id: string;

  @Column({ type: 'uuid' })
  provider_user_id: string;

  @Column({ type: 'varchar', length: 120 })
  title: string;

  @Column({ type: 'text' })
  address: string;

  @Column({ type: 'varchar', length: 80, default: 'تهران' })
  city: string;

  @Column({ type: 'varchar', length: 30, nullable: true })
  phone: string | null;

  @Column({ type: 'varchar', length: 64, default: 'Asia/Tehran' })
  timezone: string;

  @Column({ type: 'text', nullable: true })
  instructions: string | null;

  @Column({ type: 'boolean', default: true })
  active: boolean;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;
}

/** Schedule and time-based discount rules (Happy Hour, morning/evening shifts, doctor promotions). */
@Entity({ schema: S, name: 'schedule_discount_rules' })
export class ScheduleDiscountRule {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  rule_id: string;

  @Column({ type: 'uuid', nullable: true })
  provider_user_id: string | null;

  @Column({ type: 'varchar', length: 100 })
  rule_name: string;

  @Column({ type: 'varchar', length: 24, default: 'PERCENTAGE' })
  discount_type: 'PERCENTAGE' | 'FIXED_AMOUNT';

  @Column({ type: 'int', nullable: true })
  value_bps: number | null;

  @Column({ type: 'bigint', nullable: true })
  amount_minor: number | null;

  @Column({ type: 'varchar', length: 60, nullable: true })
  badge_label: string | null;

  @Column({ type: 'int', array: true, nullable: true })
  days_of_week: number[] | null;

  @Column({ type: 'varchar', length: 8, nullable: true })
  start_time: string | null;

  @Column({ type: 'varchar', length: 8, nullable: true })
  end_time: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  starts_at: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  ends_at: Date | null;

  @Column({ type: 'boolean', default: true })
  active: boolean;

  @Column({ type: 'uuid', nullable: true })
  created_by: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;
}

export const BOOKING_ENTITIES = [
  Booking,
  BookingEvent,
  ScheduleException,
  ServiceSchedulingPolicy,
  PaymentIntent,
  PaymentTransaction,
  BookingRefund,
  PlatformCommission,
  ProviderPayout,
  Promotion,
  PromotionRedemption,
  ScheduleDiscountRule,
  ProBenefitPolicy,
  CancellationPolicy,
  PayoutPolicy,
  AttendanceEvent,
  DailyScheduleOverride,
  ScheduleBreak,
  WaitlistEntry,
  StaffDelegation,
  ProviderLocation,
];
