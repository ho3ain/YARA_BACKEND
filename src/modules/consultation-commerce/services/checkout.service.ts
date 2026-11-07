import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { EntityManager, Repository } from 'typeorm';

import {
  COMMERCE_CURRENCY,
  OPEN_DECISION_KEYS,
  PAYMENT_METHODS,
  type PaymentMethod,
  type ServiceTypeKey,
} from '../constants';
import { ConsultationOrder } from '../entities/commerce.entity';
import {
  PAYMENT_GATEWAY,
  type PaymentGatewayAdapter,
} from '../../service-case/services/payment-gateway.adapter';
import { CommercePolicyService } from './policy.service';
import { FreeTrialService } from './trial.service';
import { SubscriptionService } from './subscription.service';
import { WalletService } from './wallet.service';
import { isUniqueViolation } from './helpers';

type PricingPolicy = Record<string, unknown> & {
  single_price_minor: number;
  provider_share_minor: number;
  platform_share_minor: number;
  currency: string;
};
type DoctorPolicy = Record<string, unknown> & {
  enabled: boolean;
  fee_minor: number | null;
  in_pro: boolean;
};
type SafetyPolicy = Record<string, unknown> & {
  warning_required_in_request_flow: boolean;
  notice_text_fa: string | null;
  automatic_emergency_detection: boolean;
  immediate_response_promise: boolean;
};
type FilesPolicy = Record<string, unknown> & {
  allowed_mime_types: string[];
};

export interface CreateOrderInput {
  caseId: string;
  userId: string;
  method: PaymentMethod;
  serviceTypeKey: ServiceTypeKey;
  idempotencyKey: string;
  now?: Date;
}

/** §3 / §4 / §5 / §10 / §14: explicit choice, snapshot, atomic, no fake success. */
@Injectable()
export class CheckoutService {
  constructor(
    private readonly policies: CommercePolicyService,
    private readonly trials: FreeTrialService,
    private readonly subscriptions: SubscriptionService,
    private readonly wallet: WalletService,
    @Inject(PAYMENT_GATEWAY) private readonly gateway: PaymentGatewayAdapter,
  ) {}

  private orders(manager: EntityManager): Repository<ConsultationOrder> {
    return manager.getRepository(ConsultationOrder);
  }

  async createOrder(
    manager: EntityManager,
    input: CreateOrderInput,
  ): Promise<ConsultationOrder> {
    const now = input.now ?? new Date();
    if (!PAYMENT_METHODS.includes(input.method)) {
      throw new BadRequestException('PAYMENT_METHOD_EXPLICIT_CHOICE_REQUIRED');
    }
    const existing = await this.orders(manager).findOne({
      where: { idempotency_key: input.idempotencyKey },
    });
    if (existing) return existing;
    const existingCase = await this.orders(manager).findOne({
      where: { case_id: input.caseId },
    });
    if (existingCase)
      throw new ConflictException('ORDER_ALREADY_EXISTS_FOR_CASE');

    return manager.transaction(async (tx) => {
      const doctor = await this.policies.effective<DoctorPolicy>(
        tx,
        'doctor',
        now,
      );
      if (input.serviceTypeKey === 'doctor' && doctor.enabled !== true) {
        throw new ForbiddenException('DOCTOR_SERVICE_NOT_ENABLED');
      }
      const pricing = await this.policies.effective<PricingPolicy>(
        tx,
        'pricing',
        now,
      );
      if (pricing.currency !== COMMERCE_CURRENCY) {
        throw new ServiceUnavailableException('CURRENCY_MISMATCH');
      }
      const snapshot = await this.policies.snapshot(tx, now);
      const priceSnapshot = {
        pricing_config_version: snapshot.hashes.pricing,
        amount_minor: pricing.single_price_minor,
        currency: pricing.currency,
        provider_share_minor: pricing.provider_share_minor,
        platform_share_minor: pricing.platform_share_minor,
        captured_at: snapshot.captured_at,
      };
      const amountMinor =
        input.method === 'cash' || input.method === 'compensatory'
          ? pricing.single_price_minor
          : 0;

      if (input.method === 'free_trial') {
        await this.trials.consume(tx, {
          userId: input.userId,
          caseId: input.caseId,
          serviceTypeKey: input.serviceTypeKey,
          explicitChoice: 'free_trial',
          idempotencyKey: `trial:${input.idempotencyKey}`,
          now,
        });
      } else if (input.method === 'pro_quota') {
        await this.subscriptions.consumeQuota(tx, {
          userId: input.userId,
          caseId: input.caseId,
          idempotencyKey: `quota:${input.idempotencyKey}`,
          now,
        });
      } else {
        await this.wallet.move(tx, {
          userId: input.userId,
          balanceType: input.method === 'cash' ? 'cash' : 'compensatory',
          amountMinor,
          direction: 'debit',
          reason: 'consultation_single_purchase',
          referenceType: 'consultation_order',
          referenceId: null,
          idempotencyKey: `debit:${input.idempotencyKey}`,
          policySnapshot: snapshot as unknown as Record<string, unknown>,
          now,
        });
      }

      try {
        return await this.orders(tx).save({
          case_id: input.caseId,
          user_id: input.userId,
          method: input.method,
          service_type_key: input.serviceTypeKey,
          status: 'entitlement_consumed',
          amount_minor: amountMinor,
          currency: pricing.currency,
          policy_snapshot: snapshot as unknown as Record<string, unknown>,
          price_snapshot: priceSnapshot,
          idempotency_key: input.idempotencyKey,
          gateway_error_code: null,
        } as unknown as ConsultationOrder);
      } catch (error) {
        if (!isUniqueViolation(error)) throw error;
        const winner = await this.orders(tx).findOne({
          where: { idempotency_key: input.idempotencyKey },
        });
        if (!winner) throw error;
        return winner;
      }
    });
  }

  /**
   * §3 + §12: a cash top-up is only credited after SERVER-SIDE gateway
   * callback + verification match amount/currency. The default adapter is
   * fail-closed. No PSP success is simulated anywhere in this repository.
   */
  async topUpCash(
    manager: EntityManager,
    input: {
      userId: string;
      amountMinor: number;
      paymentReference: string;
      authority: string | null;
      signature: string | null;
      gatewayTimestamp: string | null;
      idempotencyKey: string;
      now?: Date;
    },
  ): Promise<{ status: string; gateway: string }> {
    if (!Number.isInteger(input.amountMinor) || input.amountMinor <= 0) {
      throw new BadRequestException('TOP_UP_AMOUNT_INVALID');
    }
    const now = input.now ?? new Date();
    const snapshot = await this.policies.snapshot(manager, now);
    const callback = await this.gateway.verifyCallback({
      paymentReference: input.paymentReference,
      authority: input.authority,
      signature: input.signature,
      expectedAmountMinor: input.amountMinor,
      expectedCurrency: COMMERCE_CURRENCY,
      gatewayTimestamp: input.gatewayTimestamp,
    });
    if (!callback.valid) {
      throw new ServiceUnavailableException(
        `CALLBACK_VERIFICATION_FAILED: ${callback.errorCode ?? 'invalid'}`,
      );
    }
    const verification = await this.gateway.verify({
      paymentReference: input.paymentReference,
      authority: input.authority,
      expectedAmountMinor: input.amountMinor,
      expectedCurrency: COMMERCE_CURRENCY,
    });
    if (
      verification.status !== 'verified' ||
      verification.verifiedAmountMinor !== input.amountMinor ||
      verification.verifiedCurrency !== COMMERCE_CURRENCY
    ) {
      throw new ServiceUnavailableException(
        `PAYMENT_VERIFICATION_FAILED: ${verification.errorCode ?? 'unverified'}`,
      );
    }
    await this.wallet.move(manager, {
      userId: input.userId,
      balanceType: 'cash',
      amountMinor: input.amountMinor,
      direction: 'credit',
      reason: 'verified_cash_top_up',
      referenceType: 'gateway_payment',
      referenceId: null,
      idempotencyKey: input.idempotencyKey,
      policySnapshot: snapshot as unknown as Record<string, unknown>,
      now,
    });
    return { status: 'verified', gateway: this.gateway.name };
  }

  /** §5 + §10: entitlement summary + emergency notice, no invented wording. */
  async entitlements(
    manager: EntityManager,
    userId: string,
    now = new Date(),
  ): Promise<Record<string, unknown>> {
    const quota = await this.trials.ensureQuota(manager, userId, now);
    const proQuota = await this.subscriptions.remainingQuota(
      manager,
      userId,
      now,
    );
    const balances = await this.wallet.balances(
      manager,
      userId,
      quota.remaining_count,
      proQuota,
    );
    const safety = await this.policies.effective<SafetyPolicy>(
      manager,
      'safety',
      now,
    );
    const files = await this.policies.effective<FilesPolicy>(
      manager,
      'files',
      now,
    );
    return {
      ...balances,
      trial_wiped_by_pro: quota.wiped_by_pro,
      emergency: {
        warning_required: safety.warning_required_in_request_flow,
        notice_text_fa: safety.notice_text_fa,
        legal_approval_pending: safety.notice_text_fa === null,
        automatic_detection: safety.automatic_emergency_detection,
        immediate_response_promise: safety.immediate_response_promise,
      },
      allowed_file_mime_types: files.allowed_mime_types,
      open_decisions: [...OPEN_DECISION_KEYS],
    };
  }
}
