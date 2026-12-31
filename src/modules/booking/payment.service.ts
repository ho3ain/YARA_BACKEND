import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { createHash } from 'crypto';

import {
  BOOKING_OPS_SERVICE,
  activePaymentIntentSql,
  assertPaymentIntentTransition,
  findActiveCapturedPayment,
  isBookingParticipant,
  isFullyRefundedIntent,
  refundedAmountForIntent,
} from './booking.constants';
import { BookingService } from './booking.service';
import { PolicyService } from './policy.service';
import { FinanceService } from './finance.service';
import { WalletService } from '../consultation-commerce/services/wallet.service';
import { generateNumericPaymentReference } from './booking-numeric-identifiers';

export interface GatewayAdapter {
  name: string;
  initiate(input: {
    paymentReference: string;
    amountMinor: number;
    currency: string;
    callbackUrl: string;
  }): Promise<{ gatewayUrl: string | null; authority: string | null }>;
  verify(input: {
    paymentReference: string;
    authority: string | null;
    amountMinor: number;
    currency: string;
  }): Promise<{
    ok: boolean;
    transactionReference: string | null;
    errorCode: string | null;
  }>;
  verifyCallback(input: {
    paymentReference: string;
    authority: string | null;
    signature: string | null;
    gatewayTimestamp: string | null;
  }): Promise<{ ok: boolean; errorCode: string | null }>;
  refund(input: {
    paymentReference: string;
    transactionReference: string | null;
    amountMinor: number;
  }): Promise<{
    ok: boolean;
    transactionReference: string | null;
    errorCode: string | null;
  }>;
}

/**
 * Professional Sandbox Payment Gateway:
 * Used for development, testing, staging, and sandboxed in-app checkout simulation.
 * Emulates Shaparak RRN and trace generation, authority token creation,
 * and secure idempotent verification.
 */
@Injectable()
export class SandboxBookingGateway implements GatewayAdapter {
  readonly name = 'sandbox';

  async initiate(input: {
    paymentReference: string;
    amountMinor: number;
    currency: string;
    callbackUrl: string;
  }): Promise<{ gatewayUrl: string | null; authority: string | null }> {
    const authority = generateNumericPaymentReference('authority');
    const gatewayUrl = `/payment/gateway/sandbox?authority=${authority}&reference=${input.paymentReference}&amount=${input.amountMinor}`;
    return { gatewayUrl, authority };
  }

  async verify(input: {
    paymentReference: string;
    authority: string | null;
    amountMinor: number;
    currency: string;
  }): Promise<{
    ok: boolean;
    transactionReference: string | null;
    errorCode: string | null;
  }> {
    const transactionReference = generateNumericPaymentReference('gateway');
    return {
      ok: true,
      transactionReference,
      errorCode: null,
    };
  }

  async verifyCallback(input: {
    paymentReference: string;
    authority: string | null;
    signature: string | null;
    gatewayTimestamp: string | null;
  }): Promise<{ ok: boolean; errorCode: string | null }> {
    void input;
    return { ok: true, errorCode: null };
  }

  async refund(input: {
    paymentReference: string;
    transactionReference: string | null;
    amountMinor: number;
  }): Promise<{
    ok: boolean;
    transactionReference: string | null;
    errorCode: string | null;
  }> {
    void input;
    return {
      ok: true,
      transactionReference: generateNumericPaymentReference('refund'),
      errorCode: null,
    };
  }
}

/**
 * Fail-closed gateway: until a real PSP is configured, initiation throws
 * `PAYMENT_GATEWAY_NOT_CONFIGURED` and no money movement is faked.
 * A client redirect is NEVER accepted as proof of payment.
 */
@Injectable()
export class UnconfiguredBookingGateway implements GatewayAdapter {
  readonly name = 'unconfigured';

  initiate(_input: {
    paymentReference: string;
    amountMinor: number;
    currency: string;
    callbackUrl: string;
  }): Promise<{ gatewayUrl: string | null; authority: string | null }> {
    void _input;
    return Promise.reject(
      new ConflictException('PAYMENT_GATEWAY_NOT_CONFIGURED'),
    );
  }

  verify(_input: {
    paymentReference: string;
    authority: string | null;
    amountMinor: number;
    currency: string;
  }): Promise<{
    ok: boolean;
    transactionReference: string | null;
    errorCode: string | null;
  }> {
    void _input;
    return Promise.reject(
      new ConflictException('PAYMENT_GATEWAY_NOT_CONFIGURED'),
    );
  }

  verifyCallback(_input: {
    paymentReference: string;
    authority: string | null;
    signature: string | null;
    gatewayTimestamp: string | null;
  }): Promise<{ ok: boolean; errorCode: string | null }> {
    void _input;
    return Promise.reject(
      new ConflictException('PAYMENT_GATEWAY_NOT_CONFIGURED'),
    );
  }

  refund(_input: {
    paymentReference: string;
    transactionReference: string | null;
    amountMinor: number;
  }): Promise<{
    ok: boolean;
    transactionReference: string | null;
    errorCode: string | null;
  }> {
    void _input;
    return Promise.reject(
      new ConflictException('PAYMENT_GATEWAY_NOT_CONFIGURED'),
    );
  }
}

export const BOOKING_PAYMENT_GATEWAY = Symbol('BOOKING_PAYMENT_GATEWAY');

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

/**
 * Booking payment service. Mirrors the Phase 3 CasePaymentService posture:
 * idempotent initiation, server-side verification, callback hash + idempotency,
 * reconciliation on ambiguity, refund guards (no over-refund).
 */
@Injectable()
export class BookingPaymentService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly bookings: BookingService,
    private readonly wallet: WalletService,
    private readonly policies: PolicyService,
    private readonly finance: FinanceService,
  ) {}

  private getGateway(): GatewayAdapter {
    const provider = (process.env.PAYMENT_GATEWAY_PROVIDER || 'fail_closed')
      .trim()
      .toLowerCase();

    // Sandbox must be explicitly selected. Production must never silently
    // simulate a successful payment because an environment variable is absent.
    if (provider === 'sandbox') {
      return new SandboxBookingGateway();
    }

    return new UnconfiguredBookingGateway();
  }

  private async withBookingOps<T>(
    fn: (manager: EntityManager) => Promise<T>,
  ): Promise<T> {
    return this.dataSource.transaction(async (manager) => {
      await manager.query<Record<string, unknown>[]>(
        `SELECT set_config('app.rls_service', $1, true)`,
        [BOOKING_OPS_SERVICE],
      );
      return fn(manager);
    });
  }

  private async loadBooking(
    manager: EntityManager,
    bookingId: string,
    forUpdate = false,
  ): Promise<Record<string, unknown>> {
    const rows = await manager.query<Record<string, unknown>[]>(
      `SELECT * FROM booking.bookings WHERE booking_id = $1 ${forUpdate ? 'FOR UPDATE' : ''}`,
      [bookingId],
    );
    if (rows.length === 0) throw new NotFoundException('BOOKING_NOT_FOUND');
    return rows[0];
  }

  private async loadIntent(
    manager: EntityManager,
    intentId: string,
    forUpdate = false,
  ): Promise<Record<string, unknown>> {
    const rows = await manager.query<Record<string, unknown>[]>(
      `SELECT * FROM booking.payment_intents WHERE intent_id = $1 ${forUpdate ? 'FOR UPDATE' : ''}`,
      [intentId],
    );
    if (rows.length === 0)
      throw new NotFoundException('PAYMENT_INTENT_NOT_FOUND');
    return rows[0];
  }

  /**
   * Resolve the payable amount only from the booking's persisted pricing snapshot.
   * Never invent a fallback price: a missing/invalid snapshot must stop payment.
   */
  private resolveBookingPricing(
    rawSnapshot: unknown,
  ): { snapshot: Record<string, unknown>; amountMinor: number; currency: string } {
    let parsed: unknown = rawSnapshot;

    if (typeof parsed === 'string') {
      try {
        parsed = JSON.parse(parsed);
      } catch {
        throw new ConflictException('BOOKING_PRICING_SNAPSHOT_INVALID');
      }
    }

    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new ConflictException('BOOKING_PRICING_SNAPSHOT_MISSING');
    }

    const snapshot = parsed as Record<string, unknown>;
    // A base price is not a payable amount: it may exclude schedule, Pro, or
    // promotion discounts. Legacy base-only snapshots must stop payment rather
    // than silently charging the wrong amount.
    const rawAmount =
      snapshot.final_amount_minor ??
      snapshot.final_price_minor ??
      snapshot.final_payable_amount_minor;

    const amountMinor = Number(rawAmount);
    if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) {
      throw new ConflictException('BOOKING_PRICING_AMOUNT_INVALID');
    }

    const currency = String(snapshot.currency ?? 'IRR').trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(currency)) {
      throw new ConflictException('BOOKING_PRICING_CURRENCY_INVALID');
    }

    return { snapshot, amountMinor, currency };
  }

  private async transitionIntent(
    manager: EntityManager,
    intent: Record<string, unknown>,
    to: string,
    actor: 'system' | 'patient' | 'admin',
    extra?: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    assertPaymentIntentTransition(intent.status as never, to as never, actor);
    const rows = await manager.query<Record<string, unknown>[]>(
      `UPDATE booking.payment_intents
       SET status = $2::varchar,
           transaction_reference = COALESCE($3, transaction_reference),
           last_error_code = COALESCE($4, last_error_code),
           verified_at = CASE WHEN $2::varchar = 'CAPTURED' THEN now() ELSE verified_at END,
           failed_at = CASE WHEN $2::varchar = 'FAILED' THEN now() ELSE failed_at END,
           expired_at = CASE WHEN $2::varchar = 'EXPIRED' THEN now() ELSE expired_at END,
           updated_at = now()
       WHERE intent_id = $1
       RETURNING *`,
      [
        intent.intent_id,
        to,
        (extra?.transaction_reference as string | null) ?? null,
        (extra?.error_code as string | null) ?? null,
      ],
    );
    const result: Record<string, unknown> =
      Array.isArray(rows) && Array.isArray(rows[0])
        ? (rows[0][0] as Record<string, unknown>)
        : rows[0];
    return result;
  }

  /**
   * Reconcile an already-captured intent without risking the capture record.
   * A savepoint contains any failed booking update; the payment intent remains
   * CAPTURED and the caller receives an explicit reconciliation state instead
   * of a fabricated confirmation, cancellation, or compensatory credit.
   */
  private async reconcileCapturedBooking(
    manager: EntityManager,
    intent: Record<string, unknown>,
    bookingId: string,
  ): Promise<{
    bookingStatus: string;
    confirmationStatus: 'CONFIRMED' | 'RECONCILIATION_REQUIRED';
  }> {
    const rows = await manager.query<Record<string, unknown>[]>(
      `SELECT status FROM booking.bookings WHERE booking_id = $1`,
      [bookingId],
    );
    const currentStatus = (rows[0]?.status as string) ?? 'UNKNOWN';
    if (
      !['HELD', 'PENDING_CONFIRMATION', 'EXPIRED', 'CONFIRMED', 'RESCHEDULED'].includes(
        currentStatus,
      )
    ) {
      return {
        bookingStatus: currentStatus,
        confirmationStatus: ['IN_PROGRESS', 'COMPLETED', 'RESCHEDULED'].includes(
          currentStatus,
        )
          ? 'CONFIRMED'
          : 'RECONCILIATION_REQUIRED',
      };
    }

    const savepoint = 'booking_capture_confirmation';
    await manager.query(`SAVEPOINT ${savepoint}`);
    try {
      const confirmed = await this.bookings.confirmAfterPaymentInTransaction(
        manager,
        {
          bookingId,
          actorUserId: (intent.patient_user_id as string) || 'system',
          actorRole: 'patient',
        },
      );
      await manager.query(`RELEASE SAVEPOINT ${savepoint}`);
      return {
        bookingStatus: confirmed.status,
        confirmationStatus: 'CONFIRMED',
      };
    } catch {
      await manager.query(`ROLLBACK TO SAVEPOINT ${savepoint}`);
      await manager.query(`RELEASE SAVEPOINT ${savepoint}`);
      await manager.query(
        `UPDATE booking.payment_intents
         SET last_error_code = 'BOOKING_CONFIRMATION_PENDING', updated_at = now()
         WHERE intent_id = $1`,
        [intent.intent_id],
      );
      const fresh = await manager.query<Record<string, unknown>[]>(
        `SELECT status FROM booking.bookings WHERE booking_id = $1`,
        [bookingId],
      );
      return {
        bookingStatus: (fresh[0]?.status as string) ?? currentStatus,
        confirmationStatus: 'RECONCILIATION_REQUIRED',
      };
    }
  }

  /**
   * Pay a HELD booking exclusively from the patient's YARA Wallet.
   * Atomically locks wallet, checks balance >= amount, debits wallet,
   * writes immutable ledger entry, records payment intent, and confirms booking.
   */
  async payWithWallet(input: {
    bookingId: string;
    patientUserId: string;
    idempotencyKey: string;
  }): Promise<{
    intent_id: string;
    payment_reference: string;
    status: string;
    booking_status: string;
    amount_minor: number;
    currency: string;
    wallet_balance_after: number;
    replayed: boolean;
    confirmation_status?: 'CONFIRMED' | 'RECONCILIATION_REQUIRED';
  }> {
    if (!input.idempotencyKey?.trim() || input.idempotencyKey.length > 200) {
      throw new ConflictException('PAYMENT_IDEMPOTENCY_KEY_INVALID');
    }

    return this.withBookingOps(async (manager) => {
      // Serialize all payment attempts for this booking.
      const booking = await this.loadBooking(manager, input.bookingId, true);
      if (!isBookingParticipant(booking, input.patientUserId)) {
        throw new ForbiddenException('BOOKING_NOT_OWNED');
      }

      // Idempotency must be checked before requiring HELD: a retry after the
      // first request confirmed the booking must return the original result.
      const intentRows = await manager.query<Record<string, unknown>[]>(
        `SELECT *
           FROM booking.payment_intents
          WHERE booking_id = $1
          ORDER BY
            CASE WHEN status IN ('CAPTURED', 'PARTIALLY_REFUNDED', 'REFUNDED')
                 THEN 0 ELSE 1 END,
            created_at DESC
          FOR UPDATE`,
        [input.bookingId],
      );
      const refundRows = await manager.query<Record<string, unknown>[]>(
        `SELECT * FROM booking.booking_refunds WHERE booking_id = $1`,
        [input.bookingId],
      );
      const successfulStatuses = new Set([
        'CAPTURED',
        'PARTIALLY_REFUNDED',
        'REFUNDED',
      ]);
      const otherPayerConflict = intentRows.find(
        (row) =>
          row.patient_user_id !== input.patientUserId &&
          (row.idempotency_key === input.idempotencyKey ||
            successfulStatuses.has(String(row.status))),
      );
      if (otherPayerConflict) {
        throw new ConflictException(
          `BOOKING_PAYMENT_ALREADY_EXISTS: ${String(otherPayerConflict.status)}`,
        );
      }
      const samePayerRows = intentRows.filter(
        (row) => row.patient_user_id === input.patientUserId,
      );
      const activeCaptured = findActiveCapturedPayment(
        intentRows,
        input.patientUserId,
        refundRows,
      );
      const refundedForPayer = samePayerRows.find((row) =>
        isFullyRefundedIntent(row, refundRows),
      );
      const matchingAttempt = samePayerRows.find(
        (row) => row.idempotency_key === input.idempotencyKey,
      );
      const closedCapture = samePayerRows.find(
        (row) =>
          ['CAPTURED', 'PARTIALLY_REFUNDED'].includes(String(row.status)) &&
          isFullyRefundedIntent(row, refundRows),
      );
      if (closedCapture) {
        throw new ConflictException('BOOKING_PAYMENT_ALREADY_REFUNDED');
      }
      const existing = activeCaptured
        ? [activeCaptured]
        : refundedForPayer
          ? [refundedForPayer]
          : matchingAttempt
            ? [matchingAttempt]
            : [];

      if (existing.length > 0) {
        const intent = existing[0];
        if (
          ['CAPTURED', 'PARTIALLY_REFUNDED'].includes(String(intent.status)) &&
          intent !== activeCaptured
        ) {
          throw new ConflictException('BOOKING_PAYMENT_ALREADY_REFUNDED');
        }
        const walletBalances = await this.wallet.balances(
          manager,
          input.patientUserId,
        );

        if (intent.status === 'REFUNDED') {
          throw new ConflictException('BOOKING_PAYMENT_ALREADY_REFUNDED');
        }

        if (
          intent.status === 'CAPTURED' ||
          intent.status === 'PARTIALLY_REFUNDED'
        ) {
          let bookingStatus = booking.status as string;
          let confirmationStatus:
            | 'CONFIRMED'
            | 'RECONCILIATION_REQUIRED'
            | undefined;

          // Recovery path for legacy or interrupted confirmations.  Both
          // CAPTURED and partially refunded intents represent money received.
          if (
            (intent.status === 'CAPTURED' ||
              intent.status === 'PARTIALLY_REFUNDED') &&
            ['HELD', 'PENDING_CONFIRMATION', 'EXPIRED', 'CONFIRMED', 'RESCHEDULED'].includes(
              bookingStatus,
            )
          ) {
            const reconciled = await this.reconcileCapturedBooking(
              manager,
              intent,
              input.bookingId,
            );
            bookingStatus = reconciled.bookingStatus;
            confirmationStatus = reconciled.confirmationStatus;
          }

          return {
            intent_id: intent.intent_id as string,
            payment_reference: intent.payment_reference as string,
            status: intent.status as string,
            booking_status: bookingStatus,
            amount_minor: Number(intent.amount_minor),
            currency: intent.currency as string,
            wallet_balance_after: walletBalances.cash_minor,
            replayed: true,
            ...(confirmationStatus
              ? { confirmation_status: confirmationStatus }
              : {}),
          };
        }

        throw new ConflictException(
          `PAYMENT_ATTEMPT_ALREADY_EXISTS: ${String(intent.status)}`,
        );
      }

      if (booking.status !== 'HELD') {
        throw new ConflictException(
          `BOOKING_NOT_PAYABLE: ${booking.status as string}`,
        );
      }

      const { snapshot, amountMinor, currency } =
        this.resolveBookingPricing(booking.pricing_snapshot);

      // Wallet-only appointment checkout: never manufacture wallet funds.
      const walletBalances = await this.wallet.balances(
        manager,
        input.patientUserId,
      );
      if (walletBalances.cash_minor < amountMinor) {
        throw new ConflictException('INSUFFICIENT_WALLET_BALANCE');
      }

      const ledgerEntry = await this.wallet.move(manager, {
        userId: input.patientUserId,
        balanceType: 'cash',
        amountMinor,
        direction: 'debit',
        reason: 'booking_appointment_payment',
        referenceType: 'booking',
        referenceId: input.bookingId,
        idempotencyKey: `wallet_debit:${input.bookingId}:${input.idempotencyKey}`,
        policySnapshot: snapshot,
      });

      const paymentReference = generateNumericPaymentReference('wallet');
      const rows = await manager.query<Record<string, unknown>[]>(
        `INSERT INTO booking.payment_intents
           (booking_id, patient_user_id, gateway, payment_reference,
            amount_minor, currency, status, idempotency_key, policy_snapshot,
            verified_at)
         VALUES ($1, $2, 'wallet', $3, $4, $5, 'CAPTURED', $6, $7, now())
         RETURNING *`,
        [
          input.bookingId,
          input.patientUserId,
          paymentReference,
          amountMinor,
          currency,
          input.idempotencyKey,
          JSON.stringify(snapshot),
        ],
      );
      const intent = rows[0];

      await manager.query<Record<string, unknown>[]>(
        `INSERT INTO booking.payment_transactions
           (intent_id, attempt_no, gateway, payment_reference, amount_minor,
            currency, status, payload_hash, transaction_reference, processed_at)
         VALUES ($1, 1, 'wallet', $2, $3, $4, 'CAPTURED', $5, $6, now())`,
        [
          intent.intent_id,
          paymentReference,
          amountMinor,
          currency,
          sha256(`${paymentReference}:${amountMinor}:${currency}:wallet`),
          ledgerEntry.entry_id,
        ],
      );

      // Confirmation is performed only after the wallet debit and CAPTURED
      // intent have been written. The surrounding transaction must roll back
      // both if confirmation throws.
      const confirmed =
        await this.bookings.confirmAfterPaymentInTransaction(manager, {
          bookingId: input.bookingId,
          actorUserId: input.patientUserId,
          actorRole: 'patient',
        });

      // Commission and promotion side effects are intentionally not allowed
      // to change the payment result. They must be idempotent and reconciled
      // by their respective operational jobs if they fail.
      try {
        await this.finance.ensureCommission({
          bookingId: input.bookingId,
          intentId: intent.intent_id as string,
        });
      } catch {
        // Reconciliation is required; do not reverse a successful patient payment.
      }

      if (snapshot.promotion_code) {
        try {
          await this.policies.recordPromotionRedemption(manager, {
            code: String(snapshot.promotion_code),
            patientUserId: input.patientUserId,
            providerUserId: (booking.provider_user_id as string | null) ?? null,
            bookingId: input.bookingId,
            baseAmountMinor: Number(
              snapshot.base_amount_minor ??
                snapshot.base_price_minor ??
                amountMinor,
            ),
            discountAmountMinor: Number(
              snapshot.discount_amount_minor ??
                snapshot.promotion_discount_amount_minor ??
                0,
            ),
            finalAmountMinor: amountMinor,
          });
        } catch {
          // Promotion redemption must be reconciled; payment remains captured.
        }
      }

      const updatedWallet = await this.wallet.balances(
        manager,
        input.patientUserId,
      );

      return {
        intent_id: intent.intent_id as string,
        payment_reference: paymentReference,
        status: 'CAPTURED',
        booking_status: confirmed.status,
        amount_minor: amountMinor,
        currency,
        wallet_balance_after: updatedWallet.cash_minor,
        replayed: false,
      };
    });
  }

  /**
   * Appointment checkout is wallet-only. External gateways may be used by the
   * separate wallet top-up flow, never as a direct booking payment source.
   */
  async initiatePayment(input: {
    bookingId: string;
    patientUserId: string;
    idempotencyKey: string;
  }): Promise<{
    intent_id: string;
    payment_reference: string;
    status: string;
    amount_minor: number;
    currency: string;
    gateway_url: string | null;
    replayed: boolean;
  }> {
    return this.withBookingOps(async (manager) => {
      const booking = await this.loadBooking(manager, input.bookingId, true);
      if (!isBookingParticipant(booking, input.patientUserId)) {
        throw new ForbiddenException('BOOKING_NOT_OWNED');
      }
      // External direct-booking PSPs are deliberately not enabled. Wallet
      // top-up is a separate lifecycle; this route never creates an intent.
      throw new ConflictException('BOOKING_PAYMENT_WALLET_ONLY');
    });
  }

  /**
   * Verify a payment (callback / webhook). Server-side check with gateway adapter.
   * If verification fails or is ambiguous, status is set to RECONCILIATION_REQUIRED.
   */
  async verifyPayment(input: {
    paymentReference: string;
    authority?: string | null;
    signature?: string | null;
    gatewayTimestamp?: string | null;
    bookingId?: string | null;
    actorUserId?: string | null;
  }): Promise<{
    status: string;
    booking_status: string;
    confirmation_status?: 'CONFIRMED' | 'RECONCILIATION_REQUIRED';
  }> {
    return this.withBookingOps(async (manager) => {
      let rows: Record<string, unknown>[] = [];
      if (input.paymentReference) {
        rows = await manager.query<Record<string, unknown>[]>(
          `SELECT * FROM booking.payment_intents
           WHERE payment_reference = $1`,
          [input.paymentReference],
        );
      }

      if (rows.length === 0 && input.authority) {
        rows = await manager.query<Record<string, unknown>[]>(
          `SELECT * FROM booking.payment_intents
           WHERE authority = $1`,
          [input.authority],
        );
      }


      if (rows.length === 0) {
        throw new NotFoundException('PAYMENT_INTENT_NOT_FOUND');
      }
      let intent = rows[0];
      // Use the same booking -> intent lock order as payWithWallet and the
      // expiry worker.  Reload after waiting so a concurrent capture is seen.
      const booking = await this.loadBooking(
        manager,
        intent.booking_id as string,
        true,
      );
      if (
        input.actorUserId &&
        !isBookingParticipant(booking, input.actorUserId)
      ) {
        throw new ForbiddenException('BOOKING_NOT_OWNED');
      }
      const lockedIntentRows = await manager.query<Record<string, unknown>[]>(
        `SELECT * FROM booking.payment_intents
         WHERE intent_id = $1 FOR UPDATE`,
        [intent.intent_id],
      );
      intent = lockedIntentRows[0] ?? intent;
      if (input.bookingId && intent.booking_id !== input.bookingId) {
        throw new ConflictException('PAYMENT_BOOKING_MISMATCH');
      }

      // Successful financial states are terminal for callback processing.
      // Re-read and reconcile them before considering another gateway call;
      // in particular, a late failure must never undo a capture or a refund.
      if (
        intent.status === 'CAPTURED' ||
        intent.status === 'PARTIALLY_REFUNDED' ||
        intent.status === 'REFUNDED'
      ) {
        let bookingStatus: string;
        let confirmationStatus:
          | 'CONFIRMED'
          | 'RECONCILIATION_REQUIRED';

        if (intent.status === 'REFUNDED') {
          const bookingRows = await manager.query<Record<string, unknown>[]>(
            `SELECT status FROM booking.bookings WHERE booking_id = $1`,
            [intent.booking_id],
          );
          bookingStatus = (bookingRows[0]?.status as string) ?? 'UNKNOWN';
          confirmationStatus = [
            'CONFIRMED',
            'RESCHEDULED',
            'IN_PROGRESS',
            'COMPLETED',
          ].includes(bookingStatus)
            ? 'CONFIRMED'
            : 'RECONCILIATION_REQUIRED';
        } else {
          const reconciled = await this.reconcileCapturedBooking(
            manager,
            intent,
            intent.booking_id as string,
          );
          bookingStatus = reconciled.bookingStatus;
          confirmationStatus = reconciled.confirmationStatus;
        }

        return {
          status: intent.status as string,
          booking_status: bookingStatus,
          confirmation_status: confirmationStatus,
        };
      }

      const callbackKey = sha256(
        `${input.paymentReference}:${input.authority ?? ''}:${input.signature ?? ''}`,
      );
      const seen = await manager.query<Record<string, unknown>[]>(
        `SELECT 1 FROM booking.payment_transactions WHERE idempotency_key = $1 LIMIT 1`,
        [callbackKey],
      );
      if (seen.length > 0) {
        const bookingRows = await manager.query<Record<string, unknown>[]>(
          `SELECT status FROM booking.bookings WHERE booking_id = $1`,
          [intent.booking_id],
        );
        let bookingStatus = (bookingRows[0]?.status as string) ?? 'UNKNOWN';
        let confirmationStatus:
          | 'CONFIRMED'
          | 'RECONCILIATION_REQUIRED'
          | undefined;
        if (
          (intent.status === 'CAPTURED' ||
            intent.status === 'PARTIALLY_REFUNDED') &&
          ['HELD', 'PENDING_CONFIRMATION', 'EXPIRED', 'CONFIRMED', 'RESCHEDULED'].includes(
            bookingStatus,
          )
        ) {
          const reconciled = await this.reconcileCapturedBooking(
            manager,
            intent,
            intent.booking_id as string,
          );
          bookingStatus = reconciled.bookingStatus;
          confirmationStatus = reconciled.confirmationStatus;
        }
        return {
          status: intent.status as string,
          booking_status: bookingStatus,
          ...(confirmationStatus
            ? { confirmation_status: confirmationStatus }
            : {}),
        };
      }

      const gateway = this.getGateway();
      const callbackCheck = await gateway.verifyCallback({
        paymentReference: input.paymentReference,
        authority: input.authority ?? null,
        signature: input.signature ?? null,
        gatewayTimestamp: input.gatewayTimestamp ?? null,
      });

      const attemptRows = await manager.query<Record<string, unknown>[]>(
        `SELECT count(*)::int AS n FROM booking.payment_transactions WHERE intent_id = $1`,
        [intent.intent_id],
      );
      const attemptNo = Number(attemptRows[0].n) + 1;

      if (!callbackCheck.ok) {
        await manager.query<Record<string, unknown>[]>(
          `INSERT INTO booking.payment_transactions
             (intent_id, attempt_no, gateway, payment_reference, authority,
              amount_minor, currency, status, signature_hash, idempotency_key,
              error_code, processed_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, 'RECONCILIATION_REQUIRED', $8, $9, $10, now())`,
          [
            intent.intent_id,
            attemptNo,
            gateway.name,
            input.paymentReference,
            input.authority ?? null,
            Number(intent.amount_minor),
            intent.currency,
            sha256(input.signature ?? ''),
            callbackKey,
            callbackCheck.errorCode ?? 'CALLBACK_VERIFICATION_FAILED',
          ],
        );
        const updated = await this.transitionIntent(
          manager,
          intent,
          'RECONCILIATION_REQUIRED',
          'system',
          {
            error_code:
              callbackCheck.errorCode ?? 'CALLBACK_VERIFICATION_FAILED',
          },
        );
        const bookingRows = await manager.query<Record<string, unknown>[]>(
          `SELECT status FROM booking.bookings WHERE booking_id = $1`,
          [intent.booking_id],
        );
        return {
          status: updated.status as string,
          booking_status: (bookingRows[0]?.status as string) ?? 'UNKNOWN',
          confirmation_status: 'RECONCILIATION_REQUIRED',
        };
      }

      const verification = await gateway.verify({
        paymentReference: input.paymentReference,
        authority: input.authority ?? null,
        amountMinor: Number(intent.amount_minor),
        currency: intent.currency as string,
      });

      await manager.query<Record<string, unknown>[]>(
        `INSERT INTO booking.payment_transactions
           (intent_id, attempt_no, gateway, payment_reference, authority,
            amount_minor, currency, status, signature_hash, idempotency_key,
            transaction_reference, error_code, processed_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, now())`,
        [
          intent.intent_id,
          attemptNo,
          gateway.name,
          input.paymentReference,
          input.authority ?? null,
          Number(intent.amount_minor),
          intent.currency,
          verification.ok ? 'CAPTURED' : 'FAILED',
          sha256(input.signature ?? ''),
          callbackKey,
          verification.transactionReference,
          verification.errorCode,
        ],
      );

      if (!verification.ok) {
        const updated = await this.transitionIntent(
          manager,
          intent,
          'FAILED',
          'system',
          {
            error_code: verification.errorCode ?? 'PAYMENT_VERIFICATION_FAILED',
          },
        );
        const released = intent.booking_id
          ? await this.bookings.releaseUnpaidHoldInTransaction(manager, {
              bookingId: intent.booking_id as string,
            })
          : null;
        return {
          status: updated.status as string,
          booking_status: released?.status ?? 'UNKNOWN',
        };
      }

      await manager.query<Record<string, unknown>[]>(
        `UPDATE booking.payment_intents
         SET gateway_transaction_hash = $2, verification_attempts = verification_attempts + 1,
             gateway = $3, updated_at = now()
         WHERE intent_id = $1`,
        [intent.intent_id, sha256(verification.transactionReference ?? ''), gateway.name],
      );
      const updated = await this.transitionIntent(
        manager,
        intent,
        'CAPTURED',
        'system',
        {
          transaction_reference: verification.transactionReference,
        },
      );

      const bookingId = (intent.booking_id as string) || input.bookingId!;
      const reconciled = await this.reconcileCapturedBooking(
        manager,
        intent,
        bookingId,
      );
      if (reconciled.confirmationStatus === 'CONFIRMED') {
        try {
          await this.finance.ensureCommission({
            bookingId,
            intentId: intent.intent_id as string,
          });
        } catch {
          // Commission reconciliation must not invalidate a captured payment.
        }
      }

      return {
        status: updated.status as string,
        booking_status: reconciled.bookingStatus,
        confirmation_status: reconciled.confirmationStatus,
      };
    });
  }

  /** Request a refund (admin or patient for own booking). */
  async requestRefund(input: {
    bookingId: string;
    actorUserId: string;
    actorRole: 'patient' | 'admin';
    amountMinor: number;
    reason: string;
    idempotencyKey: string;
  }): Promise<{ refund_id: string; status: string; replayed: boolean }> {
    return this.withBookingOps(async (manager) => {
      const booking = await this.loadBooking(manager, input.bookingId, true);
      if (
        input.actorRole === 'patient' &&
        !isBookingParticipant(booking, input.actorUserId)
      ) {
        throw new ForbiddenException('BOOKING_NOT_OWNED');
      }

      const existing = await manager.query<Record<string, unknown>[]>(
        `SELECT * FROM booking.booking_refunds
         WHERE booking_id = $1 AND idempotency_key = $2
         LIMIT 1`,
        [input.bookingId, input.idempotencyKey],
      );
      if (existing.length > 0) {
        if (
          input.actorRole === 'patient' &&
          existing[0].requested_by !== input.actorUserId
        ) {
          throw new ForbiddenException('REFUND_NOT_OWNED');
        }
        return {
          refund_id: existing[0].refund_id as string,
          status: existing[0].status as string,
          replayed: true,
        };
      }

      const intentRows = await manager.query<Record<string, unknown>[]>(
        `SELECT pi.* FROM booking.payment_intents pi
         WHERE pi.booking_id = $1
           AND ${activePaymentIntentSql('pi')}
           AND ($2::uuid IS NULL OR pi.patient_user_id = $2::uuid)
         ORDER BY COALESCE(pi.verified_at, pi.updated_at, pi.created_at) DESC
         LIMIT 1
         FOR UPDATE`,
        [
          input.bookingId,
          input.actorRole === 'patient' ? input.actorUserId : null,
        ],
      );
      if (intentRows.length === 0) {
        throw new ConflictException('NO_CAPTURED_PAYMENT_TO_REFUND');
      }
      const intent = intentRows[0];
      const refundRows = await manager.query<Record<string, unknown>[]>(
        `SELECT * FROM booking.booking_refunds
         WHERE intent_id = $1 AND status IN ('SUCCEEDED', 'PARTIAL')`,
        [intent.intent_id],
      );
      const alreadyRefunded = Math.max(
        Number(intent.refunded_minor ?? 0),
        refundedAmountForIntent(intent, refundRows),
      );
      const remaining = Number(intent.amount_minor) - alreadyRefunded;
      if (
        !Number.isSafeInteger(input.amountMinor) ||
        input.amountMinor <= 0 ||
        !Number.isSafeInteger(alreadyRefunded) ||
        !Number.isSafeInteger(remaining) ||
        remaining <= 0 ||
        input.amountMinor > remaining
      ) {
        throw new ConflictException('REFUND_EXCEEDS_REMAINING_AMOUNT');
      }
      const updatedRefundedMinor = Math.min(
        Number(intent.amount_minor),
        alreadyRefunded + input.amountMinor,
      );

      const rows = await manager.query<Record<string, unknown>[]>(
        `INSERT INTO booking.booking_refunds
           (booking_id, intent_id, amount_minor, reason, idempotency_key,
            status, requested_by)
         VALUES ($1, $2, $3, $4, $5, 'REQUESTED', $6)
         RETURNING *`,
        [
          input.bookingId,
          intent.intent_id,
          input.amountMinor,
          input.reason,
          input.idempotencyKey,
          input.actorUserId,
        ],
      );
      const refund = rows[0];

      if (intent.gateway === 'wallet') {
        await this.wallet.move(manager, {
          userId: intent.patient_user_id as string,
          balanceType: 'cash',
          amountMinor: input.amountMinor,
          direction: 'credit',
          reason: `booking_refund:${input.reason}`,
          referenceType: 'booking_refund',
          referenceId: refund.refund_id as string,
          idempotencyKey: `wallet_refund:${refund.refund_id}`,
          policySnapshot: (booking.pricing_snapshot ?? {}) as Record<
            string,
            unknown
          >,
        });

        const isFull = input.amountMinor === remaining;
        await manager.query<Record<string, unknown>[]>(
          `UPDATE booking.booking_refunds
           SET status = $2, transaction_reference = $3, completed_at = now(), updated_at = now()
           WHERE refund_id = $1`,
          [
            refund.refund_id,
            isFull ? 'SUCCEEDED' : 'PARTIAL',
            generateNumericPaymentReference('refund'),
          ],
        );
        await manager.query<Record<string, unknown>[]>(
          `UPDATE booking.payment_intents
           SET refunded_minor = $2, updated_at = now()
           WHERE intent_id = $1`,
          [intent.intent_id, updatedRefundedMinor],
        );
        await this.transitionIntent(
          manager,
          intent,
          isFull ? 'REFUNDED' : 'PARTIALLY_REFUNDED',
          'admin',
        );

        return {
          refund_id: refund.refund_id as string,
          status: isFull ? 'SUCCEEDED' : 'PARTIAL',
          replayed: false,
        };
      }

      const gateway = new UnconfiguredBookingGateway();
      const result = await gateway.refund({
        paymentReference: intent.payment_reference as string,
        transactionReference:
          (intent.transaction_reference as string | null) ?? null,
        amountMinor: input.amountMinor,
      });

      if (!result.ok) {
        await manager.query<Record<string, unknown>[]>(
          `UPDATE booking.booking_refunds
           SET status = 'FAILED', last_error_code = $2, updated_at = now()
           WHERE refund_id = $1`,
          [refund.refund_id, result.errorCode ?? 'REFUND_FAILED'],
        );
        throw new ConflictException(
          `REFUND_GATEWAY_FAILED: ${result.errorCode ?? 'REFUND_FAILED'}`,
        );
      }

      const isFull = input.amountMinor === remaining;
      await manager.query<Record<string, unknown>[]>(
        `UPDATE booking.booking_refunds
         SET status = $2, transaction_reference = $3, completed_at = now(), updated_at = now()
         WHERE refund_id = $1`,
        [
          refund.refund_id,
          isFull ? 'SUCCEEDED' : 'PARTIAL',
          result.transactionReference,
        ],
      );
      await manager.query<Record<string, unknown>[]>(
        `UPDATE booking.payment_intents
         SET refunded_minor = $2, updated_at = now()
         WHERE intent_id = $1`,
        [intent.intent_id, updatedRefundedMinor],
      );
      await this.transitionIntent(
        manager,
        intent,
        isFull ? 'REFUNDED' : 'PARTIALLY_REFUNDED',
        'admin',
      );

      return {
        refund_id: refund.refund_id as string,
        status: isFull ? 'SUCCEEDED' : 'PARTIAL',
        replayed: false,
      };
    });
  }

  async expireStaleIntents(limit = 100): Promise<{ expired: number }> {
    return this.withBookingOps(async (manager) => {
      const rows = await manager.query<Record<string, unknown>[]>(
        `SELECT * FROM booking.payment_intents
         WHERE status IN ('CREATED', 'PENDING')
           AND created_at <= now() - interval '30 minutes'
         ORDER BY created_at ASC
         LIMIT $1
         FOR UPDATE SKIP LOCKED`,
        [limit],
      );
      let expired = 0;
      for (const intent of rows) {
        await this.transitionIntent(manager, intent, 'EXPIRED', 'system');
        expired += 1;
      }
      return { expired };
    });
  }

  async getIntent(intentId: string): Promise<Record<string, unknown>> {
    return this.withBookingOps(async (manager) => {
      const intent = await this.loadIntent(manager, intentId);
      return intent;
    });
  }

  /**
   * Return payment history only to a patient/caregiver booking party (or an
   * administrator). Once the booking has a recorded payer, financial evidence
   * is scoped to that payer on the server as well as in the UI. For legacy rows
   * without a payer, a unique identifiable payer is used; ambiguous multiple-
   * payer rows are restricted to the authenticated payer rather than exposed
   * wholesale. Rows with no identifiable payer retain legacy compatibility.
   */
  async listPaymentDetailsForBooking(input: {
    bookingId: string;
    actorUserId: string;
    actorRole: string;
  }): Promise<{
    intents: Record<string, unknown>[];
    refunds: Record<string, unknown>[];
  }> {
    return this.withBookingOps(async (manager) => {
      const booking = await this.loadBooking(manager, input.bookingId, true);
      const isAdmin = ['admin', 'super_admin'].includes(input.actorRole);
      const isPatientParty = ['patient', 'caregiver'].includes(input.actorRole);
      if (
        !isAdmin &&
        (!isPatientParty || !isBookingParticipant(booking, input.actorUserId))
      ) {
        throw new ForbiddenException('BOOKING_NOT_OWNED');
      }

      const intents = await manager.query<Record<string, unknown>[]>(
        `SELECT * FROM booking.payment_intents
         WHERE booking_id = $1
         ORDER BY created_at DESC`,
        [input.bookingId],
      );
      const refunds = await manager.query<Record<string, unknown>[]>(
        `SELECT * FROM booking.booking_refunds
         WHERE booking_id = $1
         ORDER BY created_at DESC`,
        [input.bookingId],
      );
      const recordedPayerId =
        booking.payer_user_id === null || booking.payer_user_id === undefined
          ? null
          : String(booking.payer_user_id);
      let payerId = recordedPayerId;
      if (!isAdmin && !payerId) {
        const knownPayerIds = new Set<string>();
        for (const row of [...intents, ...refunds]) {
          const rowPayer =
            (typeof row.patient_user_id === 'string' && row.patient_user_id) ||
            (typeof row.payer_user_id === 'string' && row.payer_user_id) ||
            null;
          if (rowPayer) knownPayerIds.add(String(rowPayer));
        }
        if (knownPayerIds.size === 1) {
          // A single identifiable legacy payer is safe to use for the booking
          // party view only when that payer belongs to the booking party. A
          // completely unrelated payer must not become visible through a
          // patient/booker fallback.
          const onlyPayer = [...knownPayerIds][0];
          if (!isBookingParticipant(booking, onlyPayer)) {
            throw new ForbiddenException('BOOKING_NOT_OWNED');
          }
          payerId = onlyPayer;
        } else if (knownPayerIds.size > 1) {
          // Multiple payers make the legacy fallback ambiguous. Only the
          // authenticated payer may read their own slice; never expose the
          // other payer's wallet/reference metadata to the booking party.
          if (!knownPayerIds.has(input.actorUserId)) {
            throw new ForbiddenException('BOOKING_NOT_OWNED');
          }
          payerId = input.actorUserId;
        }
        // With no identifiable payer at all, retain the legacy rows for
        // compatibility; there is no cross-payer identity to filter by.
      }
      if (isAdmin || !payerId) return { intents, refunds };

      const payerIntents = intents.filter(
        (intent) => intent.patient_user_id === payerId,
      );
      const payerRefunds = refunds.filter((refund) => {
        const refundPayer =
          (typeof refund.patient_user_id === 'string' && refund.patient_user_id) ||
          (typeof refund.payer_user_id === 'string' && refund.payer_user_id) ||
          null;
        if (refundPayer) return refundPayer === payerId;
        if (refund.intent_id === null || refund.intent_id === undefined) {
          return false;
        }
        const linkedIntent = intents.find(
          (intent) =>
            intent.intent_id !== null &&
            intent.intent_id !== undefined &&
            String(intent.intent_id) === String(refund.intent_id),
        );
        return linkedIntent?.patient_user_id === payerId;
      });
      return { intents: payerIntents, refunds: payerRefunds };
    });
  }

  async listIntentsForBooking(
    bookingId: string,
  ): Promise<Record<string, unknown>[]> {
    return this.withBookingOps(async (manager) => {
      const rows = await manager.query<Record<string, unknown>[]>(
        `SELECT * FROM booking.payment_intents
         WHERE booking_id = $1
         ORDER BY created_at DESC`,
        [bookingId],
      );
      return rows;
    });
  }

  async listRefundsForBooking(
    bookingId: string,
  ): Promise<Record<string, unknown>[]> {
    return this.withBookingOps(async (manager) => {
      const rows = await manager.query<Record<string, unknown>[]>(
        `SELECT * FROM booking.booking_refunds
         WHERE booking_id = $1
         ORDER BY created_at DESC`,
        [bookingId],
      );
      return rows;
    });
  }

  async listOpsTransactions(params: {
    status?: string;
    gateway?: string;
    search?: string;
    limit?: number;
    offset?: number;
  }): Promise<{ items: Record<string, unknown>[]; total: number }> {
    return this.withBookingOps(async (manager) => {
      const limit = Math.min(Math.max(Number(params.limit || 50), 1), 200);
      const offset = Math.max(Number(params.offset || 0), 0);
      const conditions: string[] = ['1=1'];
      const values: unknown[] = [];
      let idx = 1;

      if (params.status) {
        conditions.push(`pi.status = $${idx++}`);
        values.push(params.status);
      }
      if (params.gateway) {
        conditions.push(`pi.gateway = $${idx++}`);
        values.push(params.gateway);
      }
      if (params.search) {
        const term = `%${params.search.trim()}%`;
        conditions.push(
          `(pi.payment_reference ILIKE $${idx} OR pi.transaction_reference ILIKE $${idx} OR b.booking_number ILIKE $${idx} OR pi.authority ILIKE $${idx})`,
        );
        values.push(term);
        idx++;
      }

      const whereClause = conditions.join(' AND ');

      const countRows = await manager.query<Record<string, unknown>[]>(
        `SELECT count(*)::int AS total
         FROM booking.payment_intents pi
         LEFT JOIN booking.bookings b ON b.booking_id = pi.booking_id
         WHERE ${whereClause}`,
        values,
      );
      const total = Number(countRows[0]?.total ?? 0);

      const items = await manager.query<Record<string, unknown>[]>(
        `SELECT pi.intent_id,
                pi.booking_id,
                b.booking_number,
                pi.patient_user_id,
                pi.gateway,
                pi.payment_reference,
                pi.authority,
                pi.amount_minor,
                pi.currency,
                pi.status,
                pi.transaction_reference,
                pi.verified_at,
                pi.refunded_minor,
                pi.created_at,
                pi.updated_at,
                b.service_type_key,
                b.provider_user_id
         FROM booking.payment_intents pi
         LEFT JOIN booking.bookings b ON b.booking_id = pi.booking_id
         WHERE ${whereClause}
         ORDER BY pi.created_at DESC
         LIMIT $${idx++} OFFSET $${idx++}`,
        [...values, limit, offset],
      );

      return { items, total };
    });
  }
}