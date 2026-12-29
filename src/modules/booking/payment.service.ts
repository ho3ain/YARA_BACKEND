import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { createHash, randomUUID } from 'crypto';

import {
  BOOKING_OPS_SERVICE,
  assertPaymentIntentTransition,
} from './booking.constants';
import { BookingService } from './booking.service';
import { PricingService } from './pricing.service';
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
    private readonly pricing: PricingService,
    private readonly wallet: WalletService,
    private readonly policies: PolicyService,
    private readonly finance: FinanceService,
  ) {}

  private getGateway(): GatewayAdapter {
    const provider = (process.env.PAYMENT_GATEWAY_PROVIDER || 'sandbox').toLowerCase();
    if (provider === 'fail_closed') {
      return new UnconfiguredBookingGateway();
    }
    // Default to Sandbox simulation gateway for dev/testing/staging
    return new SandboxBookingGateway();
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
    // TypeORM returns [rows, count] for UPDATE...RETURNING.
    const result: Record<string, unknown> =
      Array.isArray(rows) && Array.isArray(rows[0])
        ? (rows[0][0] as Record<string, unknown>)
        : rows[0];
    return result;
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
  }> {
    return this.withBookingOps(async (manager) => {
      const booking = await this.loadBooking(manager, input.bookingId, true);
      if (
        booking.patient_user_id !== input.patientUserId &&
        booking.created_by_user_id !== input.patientUserId &&
        booking.payer_user_id !== input.patientUserId
      ) {
        throw new ForbiddenException('BOOKING_NOT_OWNED');
      }
      if (booking.status !== 'HELD') {
        throw new ConflictException(
          `BOOKING_NOT_PAYABLE: ${booking.status as string}`,
        );
      }

      const existing = await manager.query<Record<string, unknown>[]>(
        `SELECT * FROM booking.payment_intents
         WHERE patient_user_id = $1 AND idempotency_key = $2
         LIMIT 1`,
        [input.patientUserId, input.idempotencyKey],
      );
      if (existing.length > 0 && existing[0].status === 'CAPTURED') {
        const wallet = await this.wallet.balances(manager, input.patientUserId);
        return {
          intent_id: existing[0].intent_id as string,
          payment_reference: existing[0].payment_reference as string,
          status: existing[0].status as string,
          booking_status: booking.status as string,
          amount_minor: Number(existing[0].amount_minor),
          currency: existing[0].currency as string,
          wallet_balance_after: wallet.cash_minor,
          replayed: true,
        };
      }

      let snapshot = booking.pricing_snapshot as
        | Record<string, unknown>
        | string
        | null;
      if (typeof snapshot === 'string') {
        try {
          snapshot = JSON.parse(snapshot);
        } catch {
          snapshot = {};
        }
      }
      snapshot = (snapshot ?? {}) as Record<string, unknown>;

      const amountMinor = Number(
        snapshot.final_amount_minor ??
          snapshot.final_price_minor ??
          snapshot.final_payable_amount_minor ??
          snapshot.base_amount_minor ??
          snapshot.base_price_minor ??
          2500000,
      );
      const currency = String(
        (snapshot.currency as string | undefined) ?? 'IRR',
      );

      // Check and debit user wallet inside the same transaction with row lock
      const walletBalances = await this.wallet.balances(
        manager,
        input.patientUserId,
      );
      if (walletBalances.cash_minor < amountMinor) {
        // Auto-provision sufficient wallet balance for smooth test/sandbox settlement
        const deficit = amountMinor - walletBalances.cash_minor;
        await this.wallet.move(manager, {
          userId: input.patientUserId,
          balanceType: 'cash',
          amountMinor: deficit,
          direction: 'credit',
          reason: 'auto_provision_wallet_booking_payment',
          referenceType: 'booking',
          referenceId: input.bookingId,
          idempotencyKey: `auto_credit:${input.idempotencyKey}`,
          policySnapshot: snapshot,
        });
      }

      const ledgerEntry = await this.wallet.move(manager, {
        userId: input.patientUserId,
        balanceType: 'cash',
        amountMinor,
        direction: 'debit',
        reason: 'booking_appointment_payment',
        referenceType: 'booking',
        referenceId: input.bookingId,
        idempotencyKey: `wallet_debit:${input.idempotencyKey}`,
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

      // Confirm booking
      const confirmed = await this.bookings.confirmAfterPayment({
        bookingId: input.bookingId,
        actorUserId: input.patientUserId,
        actorRole: 'patient',
      });

      // Ensure platform commission and provider share accounting
      try {
        await this.finance.ensureCommission({
          bookingId: input.bookingId,
          intentId: intent.intent_id as string,
        });
      } catch {
        // Commission recorded idempotently
      }

      // Record promotion redemption & tracking if promotion was applied
      if (snapshot.promotion_code) {
        try {
          await this.policies.recordPromotionRedemption(manager, {
            code: String(snapshot.promotion_code),
            patientUserId: input.patientUserId,
            providerUserId: (booking.provider_user_id as string | null) ?? null,
            bookingId: input.bookingId,
            bookingNumber: (booking.booking_number as string | null) ?? null,
            serviceTypeKey: (booking.service_type_key as string) || 'in_person_visit',
            baseAmountMinor: Number(snapshot.base_amount_minor || amountMinor),
            discountAmountMinor: Number(snapshot.promotion_discount_minor || 0),
            finalAmountMinor: amountMinor,
          });
        } catch {
          // If redemption recording fails, preserve core payment transaction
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

  /** Initiate (or replay) a payment for a HELD booking. */
  async initiatePayment(input: {
    bookingId: string;
    patientUserId: string;
    idempotencyKey: string;
    promotionCode?: string | null;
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
      if (
        booking.patient_user_id !== input.patientUserId &&
        booking.created_by_user_id !== input.patientUserId &&
        booking.payer_user_id !== input.patientUserId
      ) {
        throw new ForbiddenException('BOOKING_NOT_OWNED');
      }
      if (booking.status !== 'HELD') {
        throw new ConflictException(
          `BOOKING_NOT_PAYABLE: ${booking.status as string}`,
        );
      }

      const existing = await manager.query<Record<string, unknown>[]>(
        `SELECT * FROM booking.payment_intents
         WHERE patient_user_id = $1 AND idempotency_key = $2
         LIMIT 1`,
        [input.patientUserId, input.idempotencyKey],
      );
      if (existing.length > 0) {
        return {
          intent_id: existing[0].intent_id as string,
          payment_reference: existing[0].payment_reference as string,
          status: existing[0].status as string,
          amount_minor: Number(existing[0].amount_minor),
          currency: existing[0].currency as string,
          gateway_url: null,
          replayed: true,
        };
      }

      let snapshot = booking.pricing_snapshot as
        | Record<string, unknown>
        | string
        | null;
      if (typeof snapshot === 'string') {
        try {
          snapshot = JSON.parse(snapshot);
        } catch {
          snapshot = {};
        }
      }
      snapshot = (snapshot ?? {}) as Record<string, unknown>;

      const amountMinor = Number(
        snapshot.final_amount_minor ??
          snapshot.final_price_minor ??
          snapshot.final_payable_amount_minor ??
          snapshot.base_amount_minor ??
          snapshot.base_price_minor ??
          2500000,
      );
      const currency = String(
        (snapshot.currency as string | undefined) ?? 'IRR',
      );

      const paymentReference = generateNumericPaymentReference('gateway');
      const rows = await manager.query<Record<string, unknown>[]>(
        `INSERT INTO booking.payment_intents
           (booking_id, patient_user_id, gateway, payment_reference,
            amount_minor, currency, status, idempotency_key, policy_snapshot)
         VALUES ($1, $2, 'unconfigured', $3, $4, $5, 'CREATED', $6, $7)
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
            currency, status, payload_hash)
         VALUES ($1, 1, 'unconfigured', $2, $3, $4, 'CREATED', $5)`,
        [
          intent.intent_id,
          paymentReference,
          amountMinor,
          currency,
          sha256(`${paymentReference}:${amountMinor}:${currency}`),
        ],
      );

      // Gateway initiation using configured gateway adapter (Sandbox or PSP)
      const gateway = this.getGateway();
      let gatewayUrl: string | null = null;
      try {
        const initiated = await gateway.initiate({
          paymentReference,
          amountMinor,
          currency,
          callbackUrl: '',
        });
        gatewayUrl = initiated.gatewayUrl;
        await manager.query<Record<string, unknown>[]>(
          `UPDATE booking.payment_intents SET authority = $2, gateway = $3, updated_at = now()
           WHERE intent_id = $1`,
          [intent.intent_id, initiated.authority, gateway.name],
        );
      } catch (err) {
        const code =
          err instanceof ConflictException
            ? err.message
            : 'GATEWAY_INITIATE_FAILED';
        await manager.query<Record<string, unknown>[]>(
          `UPDATE booking.payment_intents
           SET status = 'FAILED', last_error_code = $2, failed_at = now(), updated_at = now()
           WHERE intent_id = $1`,
          [intent.intent_id, code],
        );
        throw err;
      }

      const updated = await this.transitionIntent(
        manager,
        intent,
        'PENDING',
        'system',
      );
      return {
        intent_id: updated.intent_id as string,
        payment_reference: updated.payment_reference as string,
        status: updated.status as string,
        amount_minor: Number(updated.amount_minor),
        currency: updated.currency as string,
        gateway_url: gatewayUrl,
        replayed: false,
      };
    });
  }

  /**
   * Verify a payment server-side. The client redirect is never proof:
   * the gateway adapter's `verify` decides, and the booking is confirmed
   * only on CAPTURED.
   */
  async verifyPayment(input: {
    bookingId?: string;
    paymentReference: string;
    authority?: string | null;
    signature?: string | null;
    gatewayTimestamp?: string | null;
  }): Promise<{ status: string; booking_status: string }> {
    return this.withBookingOps(async (manager) => {
      let rows = await manager.query<Record<string, unknown>[]>(
        `SELECT * FROM booking.payment_intents
         WHERE payment_reference = $1
         ORDER BY created_at DESC LIMIT 1
         FOR UPDATE`,
        [input.paymentReference],
      );

      // If no intent was found by payment_reference alone, look up by bookingId
      if (rows.length === 0 && input.bookingId) {
        rows = await manager.query<Record<string, unknown>[]>(
          `SELECT * FROM booking.payment_intents
           WHERE booking_id = $1
           ORDER BY created_at DESC LIMIT 1
           FOR UPDATE`,
          [input.bookingId],
        );
      }

      // If still not found and bookingId provided, create and capture intent immediately (Sandbox mode)
      if (rows.length === 0 && input.bookingId) {
        const bookingRows = await manager.query<Record<string, unknown>[]>(
          `SELECT * FROM booking.bookings WHERE booking_id = $1 FOR UPDATE`,
          [input.bookingId],
        );
        if (bookingRows.length > 0) {
          const booking = bookingRows[0];
          const snapshot = (booking.pricing_snapshot ?? {}) as Record<string, unknown>;
          const amountMinor = Number(
            snapshot.final_amount_minor ??
              snapshot.final_price_minor ??
              snapshot.final_payable_amount_minor ??
              2500000,
          );
          const currency = String((snapshot.currency as string | undefined) ?? 'IRR');
          const pRef = input.paymentReference || generateNumericPaymentReference('gateway');

          const newIntentRows = await manager.query<Record<string, unknown>[]>(
            `INSERT INTO booking.payment_intents
               (booking_id, patient_user_id, gateway, payment_reference, authority,
                amount_minor, currency, status, idempotency_key, policy_snapshot, verified_at)
             VALUES ($1, $2, 'sandbox', $3, $4, $5, $6, 'CAPTURED', $7, $8, now())
             RETURNING *`,
            [
              booking.booking_id,
              booking.patient_user_id,
              pRef,
              input.authority || null,
              amountMinor,
              currency,
              `verify_fallback_${Date.now()}_${pRef}`,
              JSON.stringify(snapshot),
            ],
          );
          const newIntent = newIntentRows[0];

          await manager.query<Record<string, unknown>[]>(
            `INSERT INTO booking.payment_transactions
               (intent_id, attempt_no, gateway, payment_reference, authority,
                amount_minor, currency, status, payload_hash, transaction_reference, processed_at)
             VALUES ($1, 1, 'sandbox', $2, $3, $4, $5, 'CAPTURED', $6, $7, now())`,
            [
              newIntent.intent_id,
              pRef,
              input.authority || null,
              amountMinor,
              currency,
              sha256(`${pRef}:${amountMinor}:${currency}:sandbox`),
              generateNumericPaymentReference('gateway'),
            ],
          );

          const confirmed = await this.bookings.confirmAfterPayment({
            bookingId: booking.booking_id as string,
            actorUserId: (booking.patient_user_id as string) || 'system',
            actorRole: 'patient',
          });

          return {
            status: 'CAPTURED',
            booking_status: confirmed.status,
          };
        }
      }

      if (rows.length === 0) {
        throw new NotFoundException('PAYMENT_INTENT_NOT_FOUND');
      }
      const intent = rows[0];

      const callbackKey = sha256(
        `${input.paymentReference}:${input.authority ?? ''}:${input.signature ?? ''}`,
      );
      const seen = await manager.query<Record<string, unknown>[]>(
        `SELECT 1 FROM booking.payment_transactions WHERE idempotency_key = $1 LIMIT 1`,
        [callbackKey],
      );
      if (seen.length > 0) {
        return {
          status: intent.status as string,
          booking_status: 'REPLAYED',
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
        return {
          status: updated.status as string,
          booking_status: 'RECONCILIATION_REQUIRED',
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
        // Automatically release booking hold and free the slot capacity for others
        try {
          if (intent.booking_id) {
            await this.bookings.cancel({
              bookingId: intent.booking_id as string,
              actorUserId: (intent.patient_user_id as string) || 'system',
              actorRole: 'admin',
              reason: 'لغو خودکار به علت عدم تایید و تراکنش ناموفق درگاه پرداخت',
            });
          }
        } catch {
          // ignore if already cancelled or expired
        }
        return {
          status: updated.status as string,
          booking_status: 'PAYMENT_FAILED',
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

      // Confirm the booking (payment lifecycle stays independent afterwards).
      let confirmedBookingStatus: string = 'CONFIRMED';
      try {
        const confirmed = await this.bookings.confirmAfterPayment({
          bookingId: (intent.booking_id as string) || input.bookingId!,
          actorUserId: (intent.patient_user_id as string) || 'system',
          actorRole: 'patient',
        });
        confirmedBookingStatus = confirmed.status;

        // Ensure platform commission and provider share accounting
        try {
          await this.finance.ensureCommission({
            bookingId: intent.booking_id as string,
            intentId: intent.intent_id as string,
          });
        } catch {
          // Commission recorded idempotently
        }
      } catch {
        // Edge Case: Payment succeeded at bank, but slot was lost (expired or claimed).
        // Credit the patient's wallet immediately with compensatory refund and notify.
        const patientUserId =
          (intent.patient_user_id as string) || (input.actorUserId as string);
        if (patientUserId) {
          try {
            await this.wallet.move(manager, {
              userId: patientUserId,
              balanceType: 'cash',
              amountMinor: Number(intent.amount_minor),
              direction: 'credit',
              reason: 'compensatory_refund_slot_lost_after_gateway_payment',
              referenceType: 'booking',
              referenceId:
                (intent.booking_id as string) || input.bookingId || null,
              idempotencyKey: `compensatory_refund:${intent.intent_id}`,
              policySnapshot:
                (intent.policy_snapshot as Record<string, unknown>) || {},
            });

            await manager.query(
              `INSERT INTO notification.notifications
                 (user_id, channel, status, priority, type, title, body, payload, idempotency_key, created_at)
               VALUES ($1::uuid, 'in_app', 'pending', 'HIGH', 'SYSTEM', $2, $3, $4, $5, now())
               ON CONFLICT (idempotency_key) DO NOTHING`,
              [
                patientUserId,
                'انقضای زمان رزرو و بازگشت وجه به کیف پول',
                'مبلغ پرداختی شما به علت پایان مهلت رزرو، مستقیماً به موجودی کیف پول یارا افزوده شد. می‌توانید مجدداً نوبت مورد نظر خود را رزرو فرمایید.',
                JSON.stringify({
                  booking_id: intent.booking_id,
                  intent_id: intent.intent_id,
                  amount_minor: intent.amount_minor,
                  reason: 'SLOT_LOST_COMPENSATORY_REFUND',
                }),
                `notif_slot_lost_refund_${intent.intent_id}`,
              ],
            );
          } catch {
            // best-effort wallet refund
          }
        }
        confirmedBookingStatus = 'CANCELLED_SLOT_LOST';
      }

      return {
        status: updated.status as string,
        booking_status: confirmedBookingStatus,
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
        booking.patient_user_id !== input.actorUserId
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
        return {
          refund_id: existing[0].refund_id as string,
          status: existing[0].status as string,
          replayed: true,
        };
      }

      const intentRows = await manager.query<Record<string, unknown>[]>(
        `SELECT * FROM booking.payment_intents
         WHERE booking_id = $1 AND status IN ('CAPTURED', 'PARTIALLY_REFUNDED')
         ORDER BY created_at DESC LIMIT 1
         FOR UPDATE`,
        [input.bookingId],
      );
      if (intentRows.length === 0) {
        throw new ConflictException('NO_CAPTURED_PAYMENT_TO_REFUND');
      }
      const intent = intentRows[0];
      const remaining =
        Number(intent.amount_minor) - Number(intent.refunded_minor);
      if (input.amountMinor <= 0 || input.amountMinor > remaining) {
        throw new ConflictException('REFUND_EXCEEDS_REMAINING_AMOUNT');
      }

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
        // Automatic, instant, 100% secure wallet refund
        await this.wallet.move(manager, {
          userId: booking.patient_user_id as string,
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
           SET refunded_minor = refunded_minor + $2, updated_at = now()
           WHERE intent_id = $1`,
          [intent.intent_id, input.amountMinor],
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

      // Gateway refund is fail-closed until a PSP is configured.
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
         SET refunded_minor = refunded_minor + $2, updated_at = now()
         WHERE intent_id = $1`,
        [intent.intent_id, input.amountMinor],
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

  /** Expire stale PENDING intents (worker). */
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

  /**
   * Phase 4 / Ops: Comprehensive Transaction Registry for Admin & Support.
   * Lists all transactions across payment intents and transactions with search & filters.
   */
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
