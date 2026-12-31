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

/**
 * A captured (or partially refunded) intent is proof that money is still held.
 * Such a booking must never be expired by a timer, even when its original hold
 * has elapsed. A fully REFUNDED intent is historical evidence only: it must not
 * keep an unpaid-looking hold alive or reserve capacity after the refund.
 */
export const SUCCESSFUL_PAYMENT_INTENT_STATUSES = [
  'CAPTURED',
  'PARTIALLY_REFUNDED',
] as const;

function captureEventTimeSql(intentAlias: string): string {
  return `COALESCE(
    ${intentAlias}.verified_at, ${intentAlias}.updated_at, ${intentAlias}.created_at
  )`;
}

function refundEventTimeSql(intentAlias: string): string {
  return `COALESCE(
    ${intentAlias}.updated_at, ${intentAlias}.created_at, ${intentAlias}.verified_at
  )`;
}

function refundRowEventTimeSql(refundAlias: string): string {
  return `COALESCE(
    ${refundAlias}.completed_at, ${refundAlias}.updated_at,
    ${refundAlias}.requested_at, ${refundAlias}.created_at
  )`;
}

function samePayerSql(leftAlias: string, rightAlias: string): string {
  return `(
    ${leftAlias}.patient_user_id = ${rightAlias}.patient_user_id
    OR ${leftAlias}.patient_user_id IS NULL
    OR ${rightAlias}.patient_user_id IS NULL
  )`;
}

/** The greatest of the cached counter and completed refund-ledger rows. */
function refundedAmountSql(intentAlias: string): string {
  return `GREATEST(
    COALESCE(${intentAlias}.refunded_minor, 0),
    COALESCE((
      SELECT SUM(refund_row.amount_minor)
      FROM booking.booking_refunds refund_row
      WHERE refund_row.intent_id = ${intentAlias}.intent_id
        AND refund_row.status IN ('SUCCEEDED', 'PARTIAL')
    ), 0)
  )`;
}

/**
 * A refund row is a financial event in its own right. Some legacy/imported
 * rows can be complete without the intent's status/counter having been repaired.
 */
function fullyRefundedIntentSql(intentAlias: string): string {
  return `(
    ${intentAlias}.status = 'REFUNDED'
    OR COALESCE(${intentAlias}.refunded_minor, 0) >= ${intentAlias}.amount_minor
    OR COALESCE((
      SELECT SUM(full_refund.amount_minor)
      FROM booking.booking_refunds full_refund
      WHERE full_refund.intent_id = ${intentAlias}.intent_id
        AND full_refund.status IN ('SUCCEEDED', 'PARTIAL')
    ), 0) >= ${intentAlias}.amount_minor
    OR EXISTS (
      SELECT 1 FROM booking.booking_refunds successful_refund
      WHERE successful_refund.intent_id = ${intentAlias}.intent_id
        AND successful_refund.status = 'SUCCEEDED'
    )
  )`;
}

export function activePaymentIntentSql(intentAlias = 'pi'): string {
  const alias = intentAlias;
  const refundedAlias = `${alias}_refunded_intent`;
  const refundRowAlias = `${alias}_refund_row`;
  const linkedRefundAlias = `${alias}_refund_row_intent`;
  return `(
    ${alias}.status IN ('CAPTURED', 'PARTIALLY_REFUNDED')
    AND ${refundedAmountSql(alias)} < ${alias}.amount_minor
    AND NOT EXISTS (
      SELECT 1 FROM booking.payment_intents ${refundedAlias}
      WHERE ${refundedAlias}.booking_id = ${alias}.booking_id
        AND ${fullyRefundedIntentSql(refundedAlias)}
        AND (
          ${refundedAlias}.intent_id = ${alias}.intent_id
          OR (
            ${samePayerSql(refundedAlias, alias)}
            AND ${refundEventTimeSql(refundedAlias)} >= ${captureEventTimeSql(alias)}
          )
        )
    )
    AND NOT EXISTS (
      SELECT 1
      FROM booking.booking_refunds ${refundRowAlias}
      JOIN booking.payment_intents ${linkedRefundAlias}
        ON ${linkedRefundAlias}.intent_id = ${refundRowAlias}.intent_id
      WHERE ${refundRowAlias}.booking_id = ${alias}.booking_id
        AND ${linkedRefundAlias}.booking_id = ${alias}.booking_id
        AND ${refundRowAlias}.status IN ('SUCCEEDED', 'PARTIAL')
        AND ${fullyRefundedIntentSql(linkedRefundAlias)}
        AND (
          ${refundRowAlias}.intent_id = ${alias}.intent_id
          OR (
            ${samePayerSql(linkedRefundAlias, alias)}
            AND ${refundRowEventTimeSql(refundRowAlias)} >= ${captureEventTimeSql(alias)}
          )
        )
    )
  )`;
}

export function successfulPaymentExistsSql(bookingAlias = 'b'): string {
  return `EXISTS (
    SELECT 1 FROM booking.payment_intents pi
    WHERE pi.booking_id = ${bookingAlias}.booking_id
      AND ${activePaymentIntentSql('pi')}
  )`;
}

export function fullyRefundedPaymentExistsSql(bookingAlias = 'b'): string {
  const alias = bookingAlias;
  const refundedAlias = `${alias}_fully_refunded_intent`;
  return `EXISTS (
    SELECT 1 FROM booking.payment_intents ${refundedAlias}
    WHERE ${refundedAlias}.booking_id = ${alias}.booking_id
      AND ${fullyRefundedIntentSql(refundedAlias)}
      AND (
        ${alias}.payer_user_id IS NULL
        OR ${refundedAlias}.patient_user_id = ${alias}.payer_user_id
      )
  )`;
}

/** JavaScript counterpart used for locked, multi-intent recovery decisions. */
export interface PaymentIntentFinancialState {
  intent_id?: unknown;
  booking_id?: unknown;
  status?: unknown;
  patient_user_id?: unknown;
  amount_minor?: unknown;
  refunded_minor?: unknown;
  created_at?: unknown;
  updated_at?: unknown;
  verified_at?: unknown;
}

export interface BookingRefundFinancialState {
  intent_id?: unknown;
  booking_id?: unknown;
  amount_minor?: unknown;
  status?: unknown;
  patient_user_id?: unknown;
  payer_user_id?: unknown;
  requested_by?: unknown;
  completed_at?: unknown;
  updated_at?: unknown;
  requested_at?: unknown;
  created_at?: unknown;
}

function financialNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function financialTime(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const parsed = value instanceof Date
    ? value.getTime()
    : new Date(value as string).getTime();
  return Number.isFinite(parsed) ? parsed : null;
}

function firstFinancialTime(values: unknown[]): number | null {
  for (const value of values) {
    const parsed = financialTime(value);
    if (parsed !== null) return parsed;
  }
  return null;
}

function intentEventTime(
  intent: PaymentIntentFinancialState,
  refunded: boolean,
): number | null {
  const values = refunded
    ? [intent.updated_at, intent.created_at, intent.verified_at]
    : [intent.verified_at, intent.updated_at, intent.created_at];
  return firstFinancialTime(values);
}

function refundRowEventTime(
  refund: BookingRefundFinancialState,
): number | null {
  return firstFinancialTime([
    refund.completed_at,
    refund.updated_at,
    refund.requested_at,
    refund.created_at,
  ]);
}

function samePayer(
  left: { patient_user_id?: unknown },
  right: { patient_user_id?: unknown },
): boolean {
  const leftId = typeof left.patient_user_id === 'string' && left.patient_user_id
    ? left.patient_user_id
    : null;
  const rightId = typeof right.patient_user_id === 'string' && right.patient_user_id
    ? right.patient_user_id
    : null;
  // Legacy rows may not expose a payer. Never let two known, different
  // payers supersede one another; preserve the legacy fallback when unknown.
  return !leftId || !rightId || leftId === rightId;
}

function sameIntent(
  left: PaymentIntentFinancialState,
  right: { intent_id?: unknown },
): boolean {
  return left.intent_id !== null && left.intent_id !== undefined &&
    right.intent_id !== null && right.intent_id !== undefined &&
    String(left.intent_id) === String(right.intent_id);
}

function completedRefundRows(
  refunds: BookingRefundFinancialState[],
  intent: PaymentIntentFinancialState,
): BookingRefundFinancialState[] {
  return refunds.filter(
    (refund) =>
      sameIntent(intent, refund) &&
      ['SUCCEEDED', 'PARTIAL'].includes(String(refund.status).toUpperCase()),
  );
}

/** Completed ledger value, without double-counting the cached counter. */
export function refundedAmountForIntent(
  intent: PaymentIntentFinancialState,
  refunds: BookingRefundFinancialState[] = [],
): number {
  const ledgerTotal = completedRefundRows(refunds, intent).reduce(
    (total, refund) => total + Math.max(0, financialNumber(refund.amount_minor) ?? 0),
    0,
  );
  return Math.max(financialNumber(intent.refunded_minor) ?? 0, ledgerTotal);
}

export function isFullyRefundedIntent(
  intent: PaymentIntentFinancialState,
  refunds: BookingRefundFinancialState[] = [],
): boolean {
  if (String(intent.status).toUpperCase() === 'REFUNDED') return true;
  const amount = financialNumber(intent.amount_minor);
  if (amount !== null && refundedAmountForIntent(intent, refunds) >= amount) {
    return true;
  }
  // SUCCEEDED is the full-refund terminal state in this booking service;
  // PARTIAL rows become full only when their amounts reach the intent total.
  return completedRefundRows(refunds, intent).some(
    (refund) => String(refund.status).toUpperCase() === 'SUCCEEDED',
  );
}

export function findActiveCapturedPayment<T extends PaymentIntentFinancialState>(
  intents: T[],
  payerUserId?: string | null,
  refunds: BookingRefundFinancialState[] = [],
): T | null {
  const intentsById = new Map<string, T>();
  for (const intent of intents) {
    if (intent.intent_id !== null && intent.intent_id !== undefined) {
      intentsById.set(String(intent.intent_id), intent);
    }
  }

  type RefundEvent = {
    kind: 'intent' | 'row';
    index: number;
    intentId?: unknown;
    payer: unknown;
    time: number | null;
    full: boolean;
  };
  const refundEvents: RefundEvent[] = [];
  intents.forEach((intent, index) => {
    if (!isFullyRefundedIntent(intent, refunds)) return;
    refundEvents.push({
      kind: 'intent',
      index,
      intentId: intent.intent_id,
      payer: intent.patient_user_id,
      time: intentEventTime(intent, true),
      full: true,
    });
  });
  refunds.forEach((refund, index) => {
    if (!['SUCCEEDED', 'PARTIAL'].includes(String(refund.status).toUpperCase())) {
      return;
    }
    const linkedIntent = refund.intent_id === null || refund.intent_id === undefined
      ? undefined
      : intentsById.get(String(refund.intent_id));
    const payer = typeof refund.patient_user_id === 'string' && refund.patient_user_id
      ? refund.patient_user_id
      : typeof refund.payer_user_id === 'string' && refund.payer_user_id
        ? refund.payer_user_id
        : linkedIntent?.patient_user_id ?? null;
    refundEvents.push({
      kind: 'row',
      index,
      intentId: refund.intent_id,
      payer,
      time: refundRowEventTime(refund) ??
        (linkedIntent ? intentEventTime(linkedIntent, true) : null),
      full: linkedIntent
        ? isFullyRefundedIntent(linkedIntent, refunds)
        : String(refund.status).toUpperCase() === 'SUCCEEDED',
    });
  });

  const candidates = payerUserId
    ? intents.filter((intent) => intent.patient_user_id === payerUserId)
    : intents;
  const decorated = candidates.map((intent, index) => ({
    intent,
    index: intents.indexOf(intent),
    captureTime: intentEventTime(intent, false),
  }));
  decorated.sort((left, right) => {
    if (
      left.captureTime !== null && right.captureTime !== null &&
      left.captureTime !== right.captureTime
    ) {
      return right.captureTime - left.captureTime;
    }
    return left.index - right.index;
  });

  const match = decorated.find(({ intent, index }) => {
    if (!['CAPTURED', 'PARTIALLY_REFUNDED'].includes(String(intent.status).toUpperCase())) {
      return false;
    }
    // A completed refund linked directly to this intent is authoritative,
    // even when an imported row has no usable timestamp.
    if (isFullyRefundedIntent(intent, refunds)) return false;
    const captureTime = intentEventTime(intent, false);
    return !refundEvents.some((event) => {
      if (!event.full) return false;
      if (
        intent.intent_id !== null && intent.intent_id !== undefined &&
        event.intentId !== null && event.intentId !== undefined &&
        String(intent.intent_id) === String(event.intentId)
      ) {
        return true;
      }
      if (!samePayer(intent, { patient_user_id: event.payer })) return false;
      if (captureTime !== null && event.time !== null) {
        // A tie is refund-first: the capture must not be resurrected.
        return event.time >= captureTime;
      }
      // Only intent rows share the API's newest-first ordering. Separate
      // refund arrays cannot provide a safe cross-array order fallback.
      return event.kind === 'intent' && event.index <= index;
    });
  });
  return match?.intent ?? null;
}

/**
 * SQL predicate shared by capacity and conflict queries. Active captured value
 * retains capacity. A fully refunded HELD row does not reserve capacity just
 * because its original timer is still running; confirmed appointments still
 * require the explicit cancellation workflow.
 */
export function slotOccupancySql(bookingAlias = 'b'): string {
  const alias = bookingAlias;
  return `(
    ${alias}.status IN ('CONFIRMED', 'IN_PROGRESS', 'PENDING_CONFIRMATION', 'RESCHEDULED')
    OR (
      ${alias}.status = 'HELD' AND (
        ${successfulPaymentExistsSql(alias)}
        OR (
          NOT ${fullyRefundedPaymentExistsSql(alias)}
          AND (${alias}.hold_expires_at IS NULL OR ${alias}.hold_expires_at > now())
        )
      )
    )
    OR (
      ${alias}.status = 'EXPIRED' AND ${successfulPaymentExistsSql(alias)}
    )
  )`;
}

/** Patient-side parties: the subject, the booker, or the recorded payer. */
export function isBookingParticipant(
  booking: Record<string, unknown>,
  actorUserId: string,
): boolean {
  return [booking.patient_user_id, booking.created_by_user_id, booking.payer_user_id]
    .filter((value): value is string => typeof value === 'string')
    .includes(actorUserId);
}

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
    // A captured payment can arrive just after the hold worker expired an
    // unpaid-looking row.  Recovery is allowed only after the payment service
    // has verified a captured intent and rechecked slot capacity.
    from: 'EXPIRED',
    to: 'CONFIRMED',
    event: 'booking.confirmed',
    actor: 'system',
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
    to: 'RECONCILIATION_REQUIRED',
    event: 'payment.reconciliation_required',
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
    to: 'CAPTURED',
    event: 'payment.reconciled',
    actor: 'system',
  },
  {
    from: 'RECONCILIATION_REQUIRED',
    to: 'FAILED',
    event: 'payment.reconciliation_failed',
    actor: 'admin',
  },
  {
    from: 'RECONCILIATION_REQUIRED',
    to: 'FAILED',
    event: 'payment.failed',
    actor: 'system',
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
