import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { CRON_SCHEDULES } from '../../../common/scheduler/cron-schedules';
import {
  SchedulerFailureReporter,
  runGuardedCron,
} from '../../../common/scheduler/scheduler-failure';

import { InjectDataSource } from '@nestjs/typeorm';
import { createHash } from 'crypto';
import { DataSource, EntityManager } from 'typeorm';

import { AuditService } from '../../audit/services/audit.service';
import { RlsContextService } from '../../security/services/rls-context.service';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { ServiceCase } from '../entities/service-case.entity';
import {
  CasePayment,
  CaseRefund,
  type CasePaymentStatus,
} from '../entities/financial.entity';
import {
  FinancialReconciliationRun,
  GatewayCallback,
} from '../entities/hardening.entity';
import { CaseAccessPolicyService } from './access-policy.service';
import { CaseOutboxService } from './outbox.service';
import { CaseWorkflowService } from './workflow.service';
import { FinancialLedgerService } from './financial-ledger.service';
import { assertFinancialTransition } from './financial-state-machine.service';
import { OperationalMetricsService } from './operational-metrics.service';
import { PolicyRegistryService } from './policy-registry.service';
import {
  PAYMENT_GATEWAY,
  type GatewayCallbackVerificationResult,
  type GatewayRefundResult,
  type GatewayVerificationResult,
  type PaymentGatewayAdapter,
} from './payment-gateway.adapter';
import { isUniqueViolation, safeMetadata, scopedKey } from './helpers';

export interface VerifyPaymentInput {
  paymentReference: string;
  authority?: string | null;
  /** Client-supplied status/amount claims are deliberately ignored. */
  status?: string;
  signature?: string | null;
  gatewayTimestamp?: string | null;
}

export interface RefundInput {
  amountMinor: number;
  reason: string;
  idempotencyKey: string;
}

interface VerifyOptions {
  manager?: EntityManager;
  serviceContext?: boolean;
}

/**
 * Financial infrastructure: immutable price snapshot, server-side verification,
 * callback ledger, append-only financial events, explicit state machine,
 * reconciliation runs and idempotent refunds. Production gateway remains
 * unconfigured until real credentials + signed verification are supplied.
 */
@Injectable()
export class CasePaymentService {
  private readonly cronFailures = new SchedulerFailureReporter(
    new Logger(CasePaymentService.name),
  );

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @Inject(PAYMENT_GATEWAY) private readonly gateway: PaymentGatewayAdapter,
    private readonly access: CaseAccessPolicyService,
    private readonly workflow: CaseWorkflowService,
    private readonly audit: AuditService,
    private readonly outbox: CaseOutboxService,
    private readonly rls: RlsContextService,
    private readonly ledger: FinancialLedgerService,
    private readonly policies: PolicyRegistryService,
    private readonly metrics: OperationalMetricsService,
  ) {}

  private assertOwner(
    actor: AuthenticatedUser,
    serviceCase: ServiceCase,
  ): void {
    const decision = this.access.decide(actor, serviceCase, 'read');
    if (!decision.allowed) throw new ForbiddenException(decision.reason);
  }

  private snapshotOf(serviceCase: ServiceCase) {
    const snapshot = serviceCase.price_snapshot;
    if (!snapshot) throw new ConflictException('PRICE_SNAPSHOT_MISSING');
    const amount = Number(snapshot.amount_minor);
    const currency = snapshot.currency;
    const pricingConfigId = snapshot.pricing_config_id;
    const pricingVersion = Number(snapshot.pricing_version);
    if (
      !Number.isSafeInteger(amount) ||
      amount <= 0 ||
      typeof currency !== 'string' ||
      typeof pricingConfigId !== 'string' ||
      !Number.isSafeInteger(pricingVersion)
    ) {
      throw new ConflictException('PRICE_SNAPSHOT_INVALID');
    }
    return {
      amount_minor: amount,
      currency,
      commission_bps: Number(snapshot.commission_bps),
      commission_minor: Number(snapshot.commission_minor),
      provider_share_minor: Number(snapshot.provider_share_minor),
      pricing_config_id: pricingConfigId,
      pricing_version: pricingVersion,
    };
  }

  private callbackHash(input: {
    paymentReference: string;
    authority: string | null;
    signature: string | null;
    gatewayTimestamp: string | null;
    amountMinor: number;
    currency: string;
  }): string {
    return createHash('sha256')
      .update(
        JSON.stringify({
          paymentReference: input.paymentReference,
          authority: input.authority,
          signature: input.signature,
          gatewayTimestamp: input.gatewayTimestamp,
          amountMinor: input.amountMinor,
          currency: input.currency,
        }),
      )
      .digest('hex');
  }

  /** Patient payment status. Ownership is re-checked on every read. */
  async status(
    caseId: string,
    actor: AuthenticatedUser,
  ): Promise<CasePayment | null> {
    return this.dataSource.transaction(async (manager) => {
      await this.rls.applyActor(manager, actor.user_id);
      const serviceCase = await manager.getRepository(ServiceCase).findOne({
        where: { case_id: caseId },
      });
      if (!serviceCase) throw new NotFoundException('CASE_NOT_FOUND');
      this.assertOwner(actor, serviceCase);
      return manager
        .getRepository(CasePayment)
        .findOne({ where: { case_id: caseId } });
    });
  }

  async initiate(
    caseId: string,
    actor: AuthenticatedUser,
    idempotencyKey: string,
  ): Promise<CasePayment> {
    return this.dataSource.transaction(async (manager) => {
      await this.rls.applyActor(manager, actor.user_id);
      const cases = manager.getRepository(ServiceCase);
      const payments = manager.getRepository(CasePayment);
      const serviceCase = await cases.findOne({
        where: { case_id: caseId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!serviceCase) throw new NotFoundException('CASE_NOT_FOUND');
      this.assertOwner(actor, serviceCase);
      if (serviceCase.status !== 'awaiting_payment') {
        throw new ConflictException('CASE_NOT_AWAITING_PAYMENT');
      }
      const existing = await payments.findOne({ where: { case_id: caseId } });
      if (existing) return existing;
      const price = this.snapshotOf(serviceCase);
      const reconciliationPolicy = await this.policies.active(
        manager,
        'payment_reconciliation',
      );
      const staleAfterMinutes = Number(
        reconciliationPolicy.config.stale_after_minutes,
      );
      if (!Number.isSafeInteger(staleAfterMinutes) || staleAfterMinutes <= 0) {
        throw new ServiceUnavailableException(
          'PAYMENT_RECONCILIATION_POLICY_INVALID',
        );
      }
      const policySnapshot = await this.policies.snapshot(manager);
      const reference = scopedKey([
        'initiate',
        caseId,
        actor.user_id,
        idempotencyKey,
      ]);
      const initiation = await this.gateway.initiate({
        paymentReference: reference,
        amountMinor: price.amount_minor,
        currency: price.currency,
        caseId,
        ownerUserId: serviceCase.owner_user_id,
      });
      const row = payments.create({
        case_id: caseId,
        owner_user_id: serviceCase.owner_user_id,
        gateway: this.gateway.name,
        payment_reference: reference,
        authority: initiation.authority,
        amount_minor: price.amount_minor,
        currency: price.currency,
        commission_bps: price.commission_bps,
        commission_minor: price.commission_minor,
        provider_share_minor: price.provider_share_minor,
        pricing_config_id: price.pricing_config_id,
        pricing_version: price.pricing_version,
        status: 'initiated',
        transaction_reference: null,
        verified_at: null,
        failed_at: null,
        policy_snapshot: policySnapshot as unknown as Record<string, unknown>,
        expired_at: null,
        reconciliation_due_at: new Date(
          Date.now() + staleAfterMinutes * 60_000,
        ),
        last_reconciled_at: null,
        refunded_minor: 0,
        callback_idempotency_key: null,
        merchant_reference: reference,
        gateway_transaction_hash: null,
        last_error_code: null,
        verification_attempts: 0,
      });
      let saved: CasePayment;
      try {
        saved = await payments.save(row);
      } catch (error) {
        if (isUniqueViolation(error)) {
          const winner = await payments.findOne({ where: { case_id: caseId } });
          if (winner) return winner;
        }
        throw error;
      }
      await cases.update(
        { case_id: caseId },
        { payment_id: saved.payment_id, version: serviceCase.version + 1 },
      );
      await this.ledger.record({
        manager,
        caseId,
        paymentId: saved.payment_id,
        eventType: 'payment.initiated',
        fromStatus: null,
        toStatus: 'initiated',
        amountMinor: price.amount_minor,
        currency: price.currency,
        gateway: this.gateway.name,
        transactionReference: null,
        actorUserId: actor.user_id,
        metadata: { payment_reference: reference },
      });
      await this.audit.log({
        entityManager: manager,
        entityType: 'service_case_payment',
        entityId: saved.payment_id,
        action: 'payment.initiated',
        userId: actor.user_id,
        payload: safeMetadata({
          case_id: caseId,
          amount_minor: price.amount_minor,
          currency: price.currency,
        }),
      });
      await this.metrics.increment(manager, 'payment.initiated');
      return saved;
    });
  }

  /**
   * Receives a gateway reference and ALWAYS verifies the callback signature
   * (when a real adapter exists) and then the payment server-side. Client
   * status/amount are ignored. Replays and conflicting callbacks are isolated.
   */
  async verify(
    caseId: string,
    actor: AuthenticatedUser,
    input: VerifyPaymentInput,
    options: VerifyOptions = {},
  ): Promise<{ payment: CasePayment; caseStatus: string }> {
    const run = async (manager: EntityManager) => {
      if (!options.serviceContext)
        await this.rls.applyActor(manager, actor.user_id);
      const cases = manager.getRepository(ServiceCase);
      const payments = manager.getRepository(CasePayment);
      const callbacks = manager.getRepository(GatewayCallback);
      const serviceCase = await cases.findOne({
        where: { case_id: caseId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!serviceCase) throw new NotFoundException('CASE_NOT_FOUND');
      if (!options.serviceContext) this.assertOwner(actor, serviceCase);
      const payment = await payments.findOne({ where: { case_id: caseId } });
      if (!payment) throw new NotFoundException('PAYMENT_NOT_FOUND');
      if (payment.payment_reference !== input.paymentReference) {
        throw new ForbiddenException('PAYMENT_REFERENCE_MISMATCH');
      }
      if (
        input.authority &&
        payment.authority &&
        input.authority !== payment.authority
      ) {
        throw new ForbiddenException('PAYMENT_AUTHORITY_MISMATCH');
      }
      const price = this.snapshotOf(serviceCase);
      const signature = input.signature ?? null;
      const gatewayTimestamp = input.gatewayTimestamp ?? null;
      const payloadHash = this.callbackHash({
        paymentReference: payment.payment_reference,
        authority: payment.authority,
        signature,
        gatewayTimestamp,
        amountMinor: price.amount_minor,
        currency: price.currency,
      });
      const callbackKey = scopedKey([
        'callback',
        payment.payment_id,
        payloadHash,
      ]);
      const prior = await callbacks.findOne({
        where: { idempotency_key: callbackKey },
      });
      if (prior) {
        return { payment, caseStatus: serviceCase.status };
      }
      if (
        payment.callback_idempotency_key &&
        payment.callback_idempotency_key !== callbackKey
      ) {
        throw new ForbiddenException('CALLBACK_CONFLICT');
      }
      if (
        payment.status === 'succeeded' ||
        payment.status === 'refunded' ||
        payment.status === 'partially_refunded' ||
        payment.status === 'expired'
      ) {
        return { payment, caseStatus: serviceCase.status };
      }
      if (serviceCase.status !== 'awaiting_payment') {
        return { payment, caseStatus: serviceCase.status };
      }
      let callbackVerification: GatewayCallbackVerificationResult;
      try {
        callbackVerification = await this.gateway.verifyCallback({
          paymentReference: payment.payment_reference,
          authority: payment.authority,
          signature,
          expectedAmountMinor: price.amount_minor,
          expectedCurrency: price.currency,
          gatewayTimestamp,
        });
      } catch {
        callbackVerification = {
          valid: false,
          errorCode: 'GATEWAY_CALLBACK_VERIFICATION_UNAVAILABLE',
        };
      }
      const callbackRow = callbacks.create({
        case_id: caseId,
        payment_id: payment.payment_id,
        gateway: this.gateway.name,
        payment_reference: payment.payment_reference,
        authority: payment.authority,
        signature_hash: signature
          ? createHash('sha256').update(signature).digest('hex')
          : null,
        payload_hash: payloadHash,
        idempotency_key: callbackKey,
        status: 'received',
        received_at: new Date(),
        processed_at: null,
        error_code: null,
        financial_event_id: null,
      });
      let callback: GatewayCallback;
      try {
        callback = await callbacks.save(callbackRow);
      } catch (error) {
        if (!isUniqueViolation(error)) throw error;
        return { payment, caseStatus: serviceCase.status };
      }
      payment.callback_idempotency_key = callbackKey;
      payment.verification_attempts += 1;
      if (!callbackVerification.valid) {
        const previous = payment.status as CasePaymentStatus;
        const next: CasePaymentStatus = 'reconciliation_required';
        assertFinancialTransition(previous, next, 'system');
        payment.status = next;
        payment.last_error_code = callbackVerification.errorCode;
        payment.reconciliation_due_at = new Date();
        await payments.save(payment);
        callback.status = 'rejected';
        callback.error_code = callbackVerification.errorCode;
        callback.processed_at = new Date();
        await callbacks.save(callback);
        await this.ledger.record({
          manager,
          caseId,
          paymentId: payment.payment_id,
          eventType: 'payment.callback_failed',
          fromStatus: previous,
          toStatus: next,
          amountMinor: price.amount_minor,
          currency: price.currency,
          gateway: this.gateway.name,
          transactionReference: null,
          actorUserId: actor.user_id,
          metadata: { error_code: callbackVerification.errorCode ?? 'unknown' },
        });
        await this.metrics.increment(manager, 'payment.callback_failed');
        await this.metrics.increment(manager, 'payment.reconciliation');
        return { payment, caseStatus: serviceCase.status };
      }
      let verification: GatewayVerificationResult;
      try {
        verification = await this.gateway.verify({
          paymentReference: payment.payment_reference,
          authority: payment.authority,
          expectedAmountMinor: price.amount_minor,
          expectedCurrency: price.currency,
        });
      } catch {
        verification = {
          status: 'pending',
          transactionReference: null,
          verifiedAmountMinor: null,
          verifiedCurrency: null,
          errorCode: 'GATEWAY_TIMEOUT',
        };
      }
      payment.last_error_code = verification.errorCode;
      const previous = payment.status as CasePaymentStatus;
      let next: CasePaymentStatus;
      if (verification.status === 'pending') next = 'reconciliation_required';
      else if (
        verification.status === 'failed' ||
        verification.verifiedAmountMinor !== price.amount_minor ||
        verification.verifiedCurrency !== price.currency
      )
        next = 'failed';
      else next = 'succeeded';
      assertFinancialTransition(previous, next, 'system');
      payment.status = next;
      if (next === 'succeeded') {
        payment.verified_at = new Date();
        payment.transaction_reference = verification.transactionReference;
        payment.gateway_transaction_hash = verification.transactionReference
          ? createHash('sha256')
              .update(verification.transactionReference)
              .digest('hex')
          : null;
        payment.last_reconciled_at = new Date();
      } else if (next === 'failed') {
        payment.failed_at = new Date();
        payment.last_error_code =
          verification.status === 'failed'
            ? (verification.errorCode ?? 'GATEWAY_REJECTED')
            : 'AMOUNT_OR_CURRENCY_MISMATCH';
      } else {
        payment.reconciliation_due_at = new Date();
      }
      await payments.save(payment);
      const ledgerEvent = await this.ledger.record({
        manager,
        caseId,
        paymentId: payment.payment_id,
        eventType: `payment.${next}`,
        fromStatus: previous,
        toStatus: next,
        amountMinor: price.amount_minor,
        currency: price.currency,
        gateway: this.gateway.name,
        transactionReference: verification.transactionReference,
        actorUserId: actor.user_id,
        metadata: { error_code: payment.last_error_code ?? null },
      });
      callback.status = 'processed';
      callback.financial_event_id = ledgerEvent.event_id;
      callback.processed_at = new Date();
      callback.error_code = payment.last_error_code;
      await callbacks.save(callback);
      await this.audit.log({
        entityManager: manager,
        entityType: 'service_case_payment',
        entityId: payment.payment_id,
        action: `payment.${next}`,
        userId: actor.user_id,
        payload: safeMetadata({
          case_id: caseId,
          amount_minor: price.amount_minor,
          commission_minor: price.commission_minor,
          provider_share_minor: price.provider_share_minor,
        }),
      });
      await this.metrics.increment(
        manager,
        next === 'succeeded'
          ? 'payment.succeeded'
          : next === 'failed'
            ? 'payment.failed'
            : 'payment.pending',
      );
      if (next === 'succeeded') {
        await this.workflow.transition({
          manager,
          caseId,
          to: 'submitted',
          actor,
          actorKind: 'system',
          proof: { paymentVerified: true },
          paymentId: payment.payment_id,
          submittedAt: new Date(),
          serviceContext: options.serviceContext === true,
        });
        const updated = await this.workflow.transition({
          manager,
          caseId,
          to: 'awaiting_assignment',
          actor,
          actorKind: 'system',
          proof: { paymentVerified: true },
          serviceContext: options.serviceContext === true,
        });
        return { payment, caseStatus: updated.status };
      }
      return { payment, caseStatus: serviceCase.status };
    };
    if (options.manager) return run(options.manager);
    if (options.serviceContext)
      return this.rls.withService('pharmacist-ops', run);
    return this.dataSource.transaction(run);
  }

  /** Admin reconciliation of a pending/unknown payment via server verification. */
  async reconcile(
    caseId: string,
    actor: AuthenticatedUser,
  ): Promise<CasePayment> {
    return this.rls.withAdmin(actor, async (manager) => {
      const cases = manager.getRepository(ServiceCase);
      const payments = manager.getRepository(CasePayment);
      const runs = manager.getRepository(FinancialReconciliationRun);
      const serviceCase = await cases.findOne({
        where: { case_id: caseId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!serviceCase) throw new NotFoundException('CASE_NOT_FOUND');
      const payment = await payments.findOne({ where: { case_id: caseId } });
      if (!payment) throw new NotFoundException('PAYMENT_NOT_FOUND');
      const runKey = scopedKey([
        'reconcile',
        caseId,
        payment.payment_id,
        actor.user_id,
        new Date().toISOString().slice(0, 16),
      ]);
      const existingRun = await runs.findOne({
        where: { idempotency_key: runKey },
      });
      if (existingRun) return payment;
      const run = await runs.save(
        runs.create({
          gateway: this.gateway.name,
          idempotency_key: runKey,
          requested_by: actor.user_id,
          status: 'started',
          started_at: new Date(),
          finished_at: null,
          findings: {},
          error_code: null,
        }),
      );
      if (
        payment.status !== 'pending' &&
        payment.status !== 'reconciliation_required' &&
        payment.status !== 'initiated'
      ) {
        run.status = 'noop';
        run.finished_at = new Date();
        await runs.save(run);
        return payment;
      }
      let verification: GatewayVerificationResult;
      try {
        verification = await this.gateway.verify({
          paymentReference: payment.payment_reference,
          authority: payment.authority,
          expectedAmountMinor: Number(payment.amount_minor),
          expectedCurrency: payment.currency,
        });
      } catch {
        verification = {
          status: 'pending',
          transactionReference: null,
          verifiedAmountMinor: null,
          verifiedCurrency: null,
          errorCode: 'GATEWAY_TIMEOUT',
        };
      }
      const previous = payment.status as CasePaymentStatus;
      let next: CasePaymentStatus;
      if (verification.status === 'pending') next = 'reconciliation_required';
      else if (
        verification.status === 'failed' ||
        verification.verifiedAmountMinor !== Number(payment.amount_minor) ||
        verification.verifiedCurrency !== payment.currency
      )
        next = 'failed';
      else next = 'succeeded';
      assertFinancialTransition(previous, next, 'admin');
      payment.status = next;
      payment.verification_attempts += 1;
      payment.last_error_code = verification.errorCode;
      payment.last_reconciled_at = new Date();
      if (next === 'succeeded') {
        payment.verified_at = new Date();
        payment.transaction_reference = verification.transactionReference;
        payment.gateway_transaction_hash = verification.transactionReference
          ? createHash('sha256')
              .update(verification.transactionReference)
              .digest('hex')
          : null;
      } else if (next === 'failed') {
        payment.failed_at = new Date();
      } else {
        payment.reconciliation_due_at = new Date();
      }
      await payments.save(payment);
      if (next === 'succeeded' && serviceCase.status === 'awaiting_payment') {
        await this.workflow.transition({
          manager,
          caseId,
          to: 'submitted',
          actor,
          actorKind: 'system',
          serviceContext: true,
          proof: { paymentVerified: true },
          paymentId: payment.payment_id,
          submittedAt: new Date(),
        });
        await this.workflow.transition({
          manager,
          caseId,
          to: 'awaiting_assignment',
          actor,
          actorKind: 'system',
          serviceContext: true,
          proof: { paymentVerified: true },
        });
      }
      await this.ledger.record({
        manager,
        caseId,
        paymentId: payment.payment_id,
        eventType: 'payment.reconciled',
        fromStatus: previous,
        toStatus: next,
        amountMinor: Number(payment.amount_minor),
        currency: payment.currency,
        gateway: this.gateway.name,
        transactionReference: verification.transactionReference,
        actorUserId: actor.user_id,
        metadata: { run_id: run.run_id },
      });
      run.status = next === 'succeeded' ? 'completed' : 'failed';
      run.finished_at = new Date();
      run.findings = safeMetadata({
        payment_status: next,
        case_status: serviceCase.status,
      });
      run.error_code = verification.errorCode;
      await runs.save(run);
      await this.metrics.increment(manager, 'payment.reconciliation');
      await this.audit.log({
        entityManager: manager,
        entityType: 'service_case_payment',
        entityId: payment.payment_id,
        action: 'payment.reconciled',
        userId: actor.user_id,
        payload: safeMetadata({ run_id: run.run_id, payment_status: next }),
      });
      return payment;
    });
  }

  /** Refund is independent, permission-gated, idempotent, ledgered and audited. */
  async requestRefund(
    caseId: string,
    actor: AuthenticatedUser,
    input: RefundInput,
  ): Promise<CaseRefund> {
    return this.rls.withAdmin(actor, async (manager) => {
      const cases = manager.getRepository(ServiceCase);
      const payments = manager.getRepository(CasePayment);
      const refunds = manager.getRepository(CaseRefund);
      const serviceCase = await cases.findOne({
        where: { case_id: caseId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!serviceCase) throw new NotFoundException('CASE_NOT_FOUND');
      const payment = await payments.findOne({ where: { case_id: caseId } });
      if (!payment) throw new ConflictException('NO_PAYMENT_TO_REFUND');
      const key = scopedKey([
        'refund',
        caseId,
        actor.user_id,
        input.idempotencyKey,
      ]);
      // Idempotency replay must be resolved before the payment-state guard:
      // after a successful refund the payment is already 'refunded'.
      const existing = await refunds.findOne({
        where: { case_id: caseId, idempotency_key: key },
      });
      if (existing) return existing;
      if (
        payment.status !== 'succeeded' &&
        payment.status !== 'partially_refunded'
      ) {
        throw new ConflictException('PAYMENT_NOT_REFUNDABLE');
      }
      const refundPolicy = await this.policies.active(manager, 'refund');
      const allowedReasons = refundPolicy.config.allowed_reasons;
      const automatic = refundPolicy.config.automatic_refunds_enabled;
      const partialEnabled = refundPolicy.config.partial_refund_enabled;
      const approvalPermission = refundPolicy.config.refund_approval_permission;
      if (automatic !== false) {
        throw new ServiceUnavailableException(
          'AUTOMATIC_REFUND_POLICY_NOT_IMPLEMENTED',
        );
      }
      if (
        !Array.isArray(allowedReasons) ||
        !allowedReasons.includes(input.reason)
      ) {
        throw new BadRequestException('REFUND_REASON_NOT_APPROVED');
      }
      if (
        typeof approvalPermission !== 'string' ||
        !actor.permissions?.includes(approvalPermission)
      ) {
        throw new ForbiddenException('REFUND_APPROVAL_PERMISSION_REQUIRED');
      }
      const captured = Number(payment.amount_minor);
      const alreadyRefunded = Number(payment.refunded_minor ?? 0);
      const remaining = captured - alreadyRefunded;
      if (
        !Number.isSafeInteger(input.amountMinor) ||
        input.amountMinor <= 0 ||
        input.amountMinor > remaining
      ) {
        throw new BadRequestException('INVALID_REFUND_AMOUNT');
      }
      if (input.amountMinor < remaining && partialEnabled !== true) {
        throw new BadRequestException('PARTIAL_REFUND_NOT_APPROVED');
      }
      const policySnapshot = await this.policies.snapshot(manager);
      const refund = await refunds.save(
        refunds.create({
          case_id: caseId,
          payment_id: payment.payment_id,
          amount_minor: input.amountMinor,
          reason: input.reason.trim(),
          idempotency_key: key,
          status: 'requested',
          requested_by: actor.user_id,
          transaction_reference: null,
          last_error_code: null,
          completed_at: null,
          policy_snapshot: policySnapshot as unknown as Record<string, unknown>,
          gateway_callback_id: null,
          requested_at: new Date(),
          expires_at: null,
        }),
      );
      await this.ledger.record({
        manager,
        caseId,
        paymentId: payment.payment_id,
        eventType: 'refund.requested',
        fromStatus: payment.status,
        toStatus: 'requested',
        amountMinor: input.amountMinor,
        currency: payment.currency,
        gateway: this.gateway.name,
        transactionReference: null,
        actorUserId: actor.user_id,
        refundId: refund.refund_id,
        metadata: { reason_code: 'approved', refund_id: refund.refund_id },
      });
      await this.audit.log({
        entityManager: manager,
        entityType: 'service_case_refund',
        entityId: refund.refund_id,
        action: 'refund.requested',
        userId: actor.user_id,
        payload: safeMetadata({
          case_id: caseId,
          amount_minor: input.amountMinor,
        }),
      });
      await this.metrics.increment(manager, 'refund.requested');
      let result: GatewayRefundResult;
      try {
        result = await this.gateway.refund({
          paymentReference: payment.payment_reference,
          transactionReference: payment.transaction_reference,
          amountMinor: input.amountMinor,
          currency: payment.currency,
          idempotencyKey: key,
        });
      } catch {
        result = {
          status: 'pending',
          transactionReference: null,
          errorCode: 'GATEWAY_TIMEOUT',
        };
      }
      if (result.status !== 'succeeded') {
        refund.status = result.status === 'pending' ? 'pending' : 'failed';
        refund.last_error_code = result.errorCode ?? 'GATEWAY_REJECTED';
        await refunds.save(refund);
        await this.ledger.record({
          manager,
          caseId,
          paymentId: payment.payment_id,
          eventType: 'refund.failed',
          fromStatus: 'requested',
          toStatus: refund.status,
          amountMinor: input.amountMinor,
          currency: payment.currency,
          gateway: this.gateway.name,
          transactionReference: result.transactionReference,
          actorUserId: actor.user_id,
          refundId: refund.refund_id,
          metadata: { error_code: refund.last_error_code ?? 'unknown' },
        });
        await this.metrics.increment(manager, 'refund.failed');
        return refund;
      }
      const totalRefunded = alreadyRefunded + input.amountMinor;
      const fullyRefunded = totalRefunded >= captured;
      const nextPaymentStatus: CasePaymentStatus = fullyRefunded
        ? 'refunded'
        : 'partially_refunded';
      assertFinancialTransition(payment.status, nextPaymentStatus, 'admin');
      payment.status = nextPaymentStatus;
      payment.refunded_minor = totalRefunded;
      await payments.save(payment);
      refund.status = fullyRefunded ? 'succeeded' : 'partial';
      refund.transaction_reference = result.transactionReference;
      refund.completed_at = new Date();
      await refunds.save(refund);
      await this.ledger.record({
        manager,
        caseId,
        paymentId: payment.payment_id,
        eventType: fullyRefunded ? 'refund.completed' : 'refund.partial',
        fromStatus: 'requested',
        toStatus: nextPaymentStatus,
        amountMinor: input.amountMinor,
        currency: payment.currency,
        gateway: this.gateway.name,
        transactionReference: result.transactionReference,
        actorUserId: actor.user_id,
        refundId: refund.refund_id,
        metadata: { refunded_minor: totalRefunded },
      });
      await this.audit.log({
        entityManager: manager,
        entityType: 'service_case_refund',
        entityId: refund.refund_id,
        action: 'refund.completed',
        userId: actor.user_id,
        payload: safeMetadata({
          case_id: caseId,
          amount_minor: input.amountMinor,
        }),
      });
      await this.metrics.increment(manager, 'refund.succeeded');
      await this.workflow.transition({
        manager,
        caseId,
        to: 'refunded',
        actor,
        actorKind: 'admin',
        serviceContext: true,
        proof: { refundConfirmed: true, adminOverrideReason: input.reason },
        reason: input.reason,
      });
      await this.outbox.enqueue(manager, {
        eventType: 'refund.completed',
        caseId,
        recipientUserId: serviceCase.owner_user_id,
        dedupeKey: `${caseId}:refund:${refund.refund_id}`,
        payload: safeMetadata({ case_id: caseId, refund_id: refund.refund_id }),
      });
      return refund;
    });
  }

  /** BOOT-SCHED-001/002: guarded cron entry point. The worker below keeps its
   * throwing contract for admin/test callers. */
  @Cron(CRON_SCHEDULES.paymentExpiry)
  async expirePaymentsCron(): Promise<number> {
    return runGuardedCron(this.cronFailures, 'payment-expiry', 0, () =>
      this.expirePayments(new Date()),
    );
  }

  /** Worker: stale initiated/pending payments expire; never guessed as paid. */
  async expirePayments(now = new Date()): Promise<number> {
    return this.rls.withService('pharmacist-ops', async (manager) => {
      const policy = await this.policies.active(
        manager,
        'payment_reconciliation',
      );
      const staleMinutes = Number(policy.config.stale_after_minutes);
      const staleBefore = new Date(now.getTime() - staleMinutes * 60_000);
      const payments = manager.getRepository(CasePayment);
      const rows = (await payments.find()).filter(
        (row) =>
          ['initiated', 'pending', 'reconciliation_required'].includes(
            String(row.status),
          ) && (row.reconciliation_due_at ?? row.created_at) <= staleBefore,
      );
      let expired = 0;
      for (const payment of rows) {
        const previous = payment.status;
        assertFinancialTransition(previous, 'expired', 'worker');
        payment.status = 'expired';
        payment.expired_at = now;
        payment.last_error_code = 'PAYMENT_EXPIRED';
        await payments.save(payment);
        await this.ledger.record({
          manager,
          caseId: payment.case_id,
          paymentId: payment.payment_id,
          eventType: 'payment.expired',
          fromStatus: previous,
          toStatus: 'expired',
          amountMinor: Number(payment.amount_minor),
          currency: payment.currency,
          gateway: payment.gateway,
          transactionReference: payment.transaction_reference,
          actorUserId: payment.owner_user_id,
          metadata: { stale_before: staleBefore.toISOString() },
        });
        await this.metrics.increment(manager, 'payment.failed');
        await this.outbox.enqueue(manager, {
          eventType: 'payment.expired',
          caseId: payment.case_id,
          recipientUserId: payment.owner_user_id,
          dedupeKey: `${payment.payment_id}:expired`,
          payload: safeMetadata({ payment_id: payment.payment_id }),
        });
        expired += 1;
      }
      return expired;
    });
  }
}
