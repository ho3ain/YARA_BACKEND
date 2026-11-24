import { ConflictException } from '@nestjs/common';

import type {
  BookingRefundStatus,
  BookingStatus,
  PaymentIntentStatus,
  PayoutStatus,
} from './entities/booking.entities';

/**
 * Phase 4 — Scheduling, Booking & Finance constants.
 *
 * The booking, payment and consultation lifecycles are INDEPENDENT (§3.2):
 * no payment-only mutation of consultation state, no booking-as-consultation.
 * Every transition below is enforced by the backend; illegal jumps throw
 * `INVALID_*_TRANSITION` (409).
 */

export const BOOKING_OPS_SERVICE = 'booking-ops' as const;

export const BOOKING_OPERATIONS_READ = 'booking.operations.read';
export const BOOKING_OPERATIONS_MANAGE = 'booking.operations.manage';
/** Finance actions reuse the existing case-finance permission. */
export const FINANCE_PERMISSION = 'service_case.finance.manage';

export const DEFAULT_CURRENCY = 'IRR';
export const DEFAULT_SERVICE_TYPE_KEY = 'text_consultation';
export const DEFAULT_HOLD_TTL_MINUTES = 10;
export const DEFAULT_SLOT_GENERATION_DAYS = 14;
export const MAX_SLOT_GENERATION_DAYS = 60;

// ── Booking state machine ────────────────────────────────────────────────
export type BookingActorKind = 'patient' | 'provider' | 'system' | 'admin';

export const BOOKING_TRANSITIONS: ReadonlyArray<{
  from: BookingStatus;
  to: BookingStatus;
  event: string;
  actor: BookingActorKind;
}> = [
  {
    from: 'HELD',
    to: 'CONFIRMED',
    event: 'booking.confirmed',
    actor: 'system',
  },
  {
    from: 'HELD',
    to: 'CONFIRMED',
    event: 'booking.confirmed',
    actor: 'patient',
  },
  {
    from: 'HELD',
    to: 'CONFIRMED',
    event: 'booking.confirmed',
    actor: 'provider',
  },
  {
    from: 'HELD',
    to: 'CONFIRMED',
    event: 'booking.confirmed',
    actor: 'admin',
  },
  {
    from: 'HELD',
    to: 'PENDING_CONFIRMATION',
    event: 'booking.pending_confirmation',
    actor: 'patient',
  },
  {
    from: 'HELD',
    to: 'PENDING_CONFIRMATION',
    event: 'booking.pending_confirmation',
    actor: 'system',
  },
  { from: 'HELD', to: 'EXPIRED', event: 'booking.expired', actor: 'system' },
  {
    from: 'HELD',
    to: 'CANCELLED',
    event: 'booking.cancelled',
    actor: 'patient',
  },
  {
    from: 'HELD',
    to: 'CANCELLED',
    event: 'booking.cancelled',
    actor: 'provider',
  },
  { from: 'HELD', to: 'CANCELLED', event: 'booking.cancelled', actor: 'admin' },
  {
    from: 'PENDING_CONFIRMATION',
    to: 'CONFIRMED',
    event: 'booking.confirmed',
    actor: 'provider',
  },
  {
    from: 'PENDING_CONFIRMATION',
    to: 'CONFIRMED',
    event: 'booking.confirmed',
    actor: 'admin',
  },
  {
    from: 'PENDING_CONFIRMATION',
    to: 'CONFIRMED',
    event: 'booking.confirmed',
    actor: 'system',
  },
  {
    from: 'PENDING_CONFIRMATION',
    to: 'REJECTED',
    event: 'booking.rejected',
    actor: 'provider',
  },
  {
    from: 'PENDING_CONFIRMATION',
    to: 'REJECTED',
    event: 'booking.rejected',
    actor: 'admin',
  },
  {
    from: 'PENDING_CONFIRMATION',
    to: 'CANCELLED',
    event: 'booking.cancelled',
    actor: 'patient',
  },
  {
    from: 'PENDING_CONFIRMATION',
    to: 'CANCELLED',
    event: 'booking.cancelled',
    actor: 'admin',
  },
  {
    from: 'CONFIRMED',
    to: 'IN_PROGRESS',
    event: 'booking.in_progress',
    actor: 'system',
  },
  {
    from: 'CONFIRMED',
    to: 'IN_PROGRESS',
    event: 'booking.in_progress',
    actor: 'admin',
  },
  {
    from: 'CONFIRMED',
    to: 'COMPLETED',
    event: 'booking.completed',
    actor: 'system',
  },
  {
    from: 'CONFIRMED',
    to: 'COMPLETED',
    event: 'booking.completed',
    actor: 'provider',
  },
  {
    from: 'CONFIRMED',
    to: 'COMPLETED',
    event: 'booking.completed',
    actor: 'admin',
  },
  {
    from: 'CONFIRMED',
    to: 'NO_SHOW',
    event: 'booking.no_show',
    actor: 'provider',
  },
  {
    from: 'CONFIRMED',
    to: 'NO_SHOW',
    event: 'booking.no_show',
    actor: 'admin',
  },
  {
    from: 'CONFIRMED',
    to: 'NO_SHOW',
    event: 'booking.no_show',
    actor: 'system',
  },
  {
    from: 'CONFIRMED',
    to: 'CANCELLED',
    event: 'booking.cancelled',
    actor: 'patient',
  },
  {
    from: 'CONFIRMED',
    to: 'CANCELLED',
    event: 'booking.cancelled',
    actor: 'provider',
  },
  {
    from: 'CONFIRMED',
    to: 'CANCELLED',
    event: 'booking.cancelled',
    actor: 'admin',
  },
  {
    from: 'CONFIRMED',
    to: 'RESCHEDULED',
    event: 'booking.rescheduled',
    actor: 'patient',
  },
  {
    from: 'CONFIRMED',
    to: 'RESCHEDULED',
    event: 'booking.rescheduled',
    actor: 'provider',
  },
  {
    from: 'CONFIRMED',
    to: 'RESCHEDULED',
    event: 'booking.rescheduled',
    actor: 'admin',
  },
  {
    from: 'IN_PROGRESS',
    to: 'COMPLETED',
    event: 'booking.completed',
    actor: 'system',
  },
  {
    from: 'IN_PROGRESS',
    to: 'COMPLETED',
    event: 'booking.completed',
    actor: 'provider',
  },
  {
    from: 'IN_PROGRESS',
    to: 'COMPLETED',
    event: 'booking.completed',
    actor: 'admin',
  },
  {
    from: 'IN_PROGRESS',
    to: 'NO_SHOW',
    event: 'booking.no_show',
    actor: 'provider',
  },
  {
    from: 'RESCHEDULED',
    to: 'IN_PROGRESS',
    event: 'booking.in_progress',
    actor: 'system',
  },
  {
    from: 'RESCHEDULED',
    to: 'IN_PROGRESS',
    event: 'booking.in_progress',
    actor: 'provider',
  },
  {
    from: 'RESCHEDULED',
    to: 'CONFIRMED',
    event: 'booking.confirmed',
    actor: 'system',
  },
  {
    from: 'RESCHEDULED',
    to: 'CONFIRMED',
    event: 'booking.confirmed',
    actor: 'provider',
  },
  {
    from: 'RESCHEDULED',
    to: 'CANCELLED',
    event: 'booking.cancelled',
    actor: 'patient',
  },
  {
    from: 'RESCHEDULED',
    to: 'CANCELLED',
    event: 'booking.cancelled',
    actor: 'provider',
  },
  {
    from: 'RESCHEDULED',
    to: 'CANCELLED',
    event: 'booking.cancelled',
    actor: 'admin',
  },
];

export function assertBookingTransition(
  from: BookingStatus,
  to: BookingStatus,
  actor: BookingActorKind,
): void {
  const allowed = BOOKING_TRANSITIONS.some(
    (t) => t.from === from && t.to === to && t.actor === actor,
  );
  if (!allowed) {
    throw new ConflictException(
      `INVALID_BOOKING_TRANSITION: ${from} -> ${to} by ${actor}`,
    );
  }
}

// ── Payment intent state machine (adapted from FINANCIAL_TRANSITIONS) ────
export const PAYMENT_INTENT_TRANSITIONS: ReadonlyArray<{
  from: PaymentIntentStatus;
  to: PaymentIntentStatus;
  event: string;
  actor: BookingActorKind;
}> = [
  { from: 'CREATED', to: 'PENDING', event: 'payment.pending', actor: 'system' },
  {
    from: 'CREATED',
    to: 'CANCELLED',
    event: 'payment.cancelled',
    actor: 'patient',
  },
  { from: 'CREATED', to: 'EXPIRED', event: 'payment.expired', actor: 'system' },
  {
    from: 'PENDING',
    to: 'AUTHORIZED',
    event: 'payment.authorized',
    actor: 'system',
  },
  {
    from: 'PENDING',
    to: 'CAPTURED',
    event: 'payment.captured',
    actor: 'system',
  },
  { from: 'PENDING', to: 'FAILED', event: 'payment.failed', actor: 'system' },
  { from: 'PENDING', to: 'EXPIRED', event: 'payment.expired', actor: 'system' },
  {
    from: 'PENDING',
    to: 'RECONCILIATION_REQUIRED',
    event: 'payment.reconciliation_required',
    actor: 'system',
  },
  {
    from: 'PENDING',
    to: 'CANCELLED',
    event: 'payment.cancelled',
    actor: 'patient',
  },
  {
    from: 'AUTHORIZED',
    to: 'CAPTURED',
    event: 'payment.captured',
    actor: 'system',
  },
  {
    from: 'AUTHORIZED',
    to: 'FAILED',
    event: 'payment.failed',
    actor: 'system',
  },
  {
    from: 'AUTHORIZED',
    to: 'EXPIRED',
    event: 'payment.expired',
    actor: 'system',
  },
  {
    from: 'RECONCILIATION_REQUIRED',
    to: 'CAPTURED',
    event: 'payment.reconciled',
    actor: 'admin',
  },
  {
    from: 'RECONCILIATION_REQUIRED',
    to: 'FAILED',
    event: 'payment.reconciliation_failed',
    actor: 'admin',
  },
  {
    from: 'RECONCILIATION_REQUIRED',
    to: 'EXPIRED',
    event: 'payment.expired',
    actor: 'system',
  },
  {
    from: 'CAPTURED',
    to: 'PARTIALLY_REFUNDED',
    event: 'refund.partial',
    actor: 'admin',
  },
  {
    from: 'CAPTURED',
    to: 'REFUNDED',
    event: 'refund.completed',
    actor: 'admin',
  },
  {
    from: 'PARTIALLY_REFUNDED',
    to: 'REFUNDED',
    event: 'refund.completed',
    actor: 'admin',
  },
  {
    from: 'PARTIALLY_REFUNDED',
    to: 'PARTIALLY_REFUNDED',
    event: 'refund.partial',
    actor: 'admin',
  },
];

export function assertPaymentIntentTransition(
  from: PaymentIntentStatus,
  to: PaymentIntentStatus,
  actor: BookingActorKind,
): void {
  const allowed = PAYMENT_INTENT_TRANSITIONS.some(
    (t) => t.from === from && t.to === to && t.actor === actor,
  );
  if (!allowed) {
    throw new ConflictException(
      `INVALID_PAYMENT_TRANSITION: ${from} -> ${to} by ${actor}`,
    );
  }
}

// ── Refund state machine ─────────────────────────────────────────────────
export const BOOKING_REFUND_TRANSITIONS: ReadonlyArray<{
  from: BookingRefundStatus;
  to: BookingRefundStatus;
  event: string;
  actor: BookingActorKind;
}> = [
  {
    from: 'REQUESTED',
    to: 'PENDING',
    event: 'refund.pending',
    actor: 'system',
  },
  {
    from: 'REQUESTED',
    to: 'REJECTED',
    event: 'refund.rejected',
    actor: 'admin',
  },
  {
    from: 'PENDING',
    to: 'SUCCEEDED',
    event: 'refund.completed',
    actor: 'system',
  },
  { from: 'PENDING', to: 'PARTIAL', event: 'refund.partial', actor: 'system' },
  { from: 'PENDING', to: 'FAILED', event: 'refund.failed', actor: 'system' },
  {
    from: 'PENDING',
    to: 'RECONCILIATION_REQUIRED',
    event: 'refund.reconciliation_required',
    actor: 'system',
  },
  { from: 'FAILED', to: 'PENDING', event: 'refund.retry', actor: 'admin' },
  {
    from: 'RECONCILIATION_REQUIRED',
    to: 'SUCCEEDED',
    event: 'refund.reconciled',
    actor: 'admin',
  },
  {
    from: 'RECONCILIATION_REQUIRED',
    to: 'FAILED',
    event: 'refund.reconciliation_failed',
    actor: 'admin',
  },
];

export function assertBookingRefundTransition(
  from: BookingRefundStatus,
  to: BookingRefundStatus,
  actor: BookingActorKind,
): void {
  const allowed = BOOKING_REFUND_TRANSITIONS.some(
    (t) => t.from === from && t.to === to && t.actor === actor,
  );
  if (!allowed) {
    throw new ConflictException(
      `INVALID_REFUND_TRANSITION: ${from} -> ${to} by ${actor}`,
    );
  }
}

// ── Payout state machine ─────────────────────────────────────────────────
export const PAYOUT_TRANSITIONS: ReadonlyArray<{
  from: PayoutStatus;
  to: PayoutStatus;
  event: string;
  actor: BookingActorKind;
}> = [
  {
    from: 'PENDING',
    to: 'ELIGIBLE',
    event: 'payout.eligible',
    actor: 'system',
  },
  { from: 'PENDING', to: 'ON_HOLD', event: 'payout.on_hold', actor: 'system' },
  {
    from: 'ELIGIBLE',
    to: 'PROCESSING',
    event: 'payout.processing',
    actor: 'admin',
  },
  { from: 'ELIGIBLE', to: 'ON_HOLD', event: 'payout.on_hold', actor: 'admin' },
  { from: 'PROCESSING', to: 'PAID', event: 'payout.completed', actor: 'admin' },
  { from: 'PROCESSING', to: 'FAILED', event: 'payout.failed', actor: 'admin' },
  { from: 'FAILED', to: 'PROCESSING', event: 'payout.retry', actor: 'admin' },
  { from: 'PAID', to: 'REVERSED', event: 'payout.reversed', actor: 'admin' },
  {
    from: 'ON_HOLD',
    to: 'ELIGIBLE',
    event: 'payout.eligible',
    actor: 'system',
  },
  { from: 'ON_HOLD', to: 'PENDING', event: 'payout.pending', actor: 'admin' },
];

export function assertPayoutTransition(
  from: PayoutStatus,
  to: PayoutStatus,
  actor: BookingActorKind,
): void {
  const allowed = PAYOUT_TRANSITIONS.some(
    (t) => t.from === from && t.to === to && t.actor === actor,
  );
  if (!allowed) {
    throw new ConflictException(
      `INVALID_PAYOUT_TRANSITION: ${from} -> ${to} by ${actor}`,
    );
  }
}

// ── Policy effectiveness (mirrors ServiceCatalogService.isEffective) ─────
export function isEffectivePolicy(row: {
  active: boolean;
  validation_status: string;
  approval_status: string;
  effective_from: Date | null;
}): boolean {
  if (row.active !== true) return false;
  if (row.validation_status !== 'validated') return false;
  if (
    !['product_approved', 'owner_frozen', 'reconfirmed'].includes(
      row.approval_status,
    )
  ) {
    return false;
  }
  if (row.effective_from && row.effective_from.getTime() > Date.now()) {
    return false;
  }
  return true;
}

/** Integer minor-unit money helpers (no float, no FX conversion). */
export function assertMinorUnits(value: number, label: string): number {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new ConflictException(`INVALID_MONEY_AMOUNT:${label}`);
  }
  return value;
}

export function applyBps(amountMinor: number, bps: number): number {
  assertMinorUnits(amountMinor, 'amount_minor');
  if (!Number.isSafeInteger(bps) || bps < 0 || bps > 10000) {
    throw new ConflictException('INVALID_BPS');
  }
  return Math.floor((amountMinor * bps) / 10000);
}
