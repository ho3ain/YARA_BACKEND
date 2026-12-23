import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { EntityManager, Repository } from 'typeorm';

import { COMMERCE_CURRENCY } from '../constants';
import {
  ConsultationOrder,
  ProPlan,
  QuotaConsumption,
  UserSubscription,
} from '../entities/commerce.entity';
import { CommercePolicyService } from './policy.service';
import { FreeTrialService } from './trial.service';
import { WalletService } from './wallet.service';
import { isUniqueViolation } from './helpers';

type ProPolicy = Record<string, unknown> & {
  pharmacist_only: boolean;
  trial_wiped_on_purchase: boolean;
  quota_carry_over: boolean;
  unused_quota_expires: boolean;
};

export interface PlanInput {
  key: string;
  quotaPerPeriod: number;
  priceMinor: number | null;
  durationDays: number | null;
  actorUserId: string;
  reason: string;
}

/** §4: three Pro plans, period quota, no carry-over, Pro wipes Free Trial. */
@Injectable()
export class SubscriptionService {
  constructor(
    private readonly policies: CommercePolicyService,
    private readonly trials: FreeTrialService,
    private readonly wallet: WalletService,
  ) {}

  private plans(manager: EntityManager): Repository<ProPlan> {
    return manager.getRepository(ProPlan);
  }

  private subscriptions(manager: EntityManager): Repository<UserSubscription> {
    return manager.getRepository(UserSubscription);
  }

  private consumptions(manager: EntityManager): Repository<QuotaConsumption> {
    return manager.getRepository(QuotaConsumption);
  }

  async seedPlans(
    manager: EntityManager,
    actorUserId: string,
    now = new Date(),
  ): Promise<ProPlan[]> {
    const policy = await this.policies.effective<{ plan_quotas: number[] }>(
      manager,
      'pro',
      now,
    );
    const created: ProPlan[] = [];
    for (let i = 0; i < policy.plan_quotas.length; i += 1) {
      const key = `pro_${policy.plan_quotas[i]}`;
      const existing = await this.plans(manager).findOne({
        where: { key, version: 1 },
      });
      if (existing) {
        created.push(existing);
        continue;
      }
      created.push(
        await this.plans(manager).save({
          key,
          quota_per_period: policy.plan_quotas[i],
          price_minor: null, // §15: Pro prices are NOT decided
          duration_days: null, // §15: subscription duration is NOT decided
          currency: COMMERCE_CURRENCY,
          active: false,
          version: 1,
          approval_status: 'awaiting_product_approval',
        } as ProPlan),
      );
    }
    void actorUserId;
    return created;
  }

  async createPlan(manager: EntityManager, input: PlanInput): Promise<ProPlan> {
    if (!Number.isInteger(input.quotaPerPeriod) || input.quotaPerPeriod <= 0) {
      throw new BadRequestException('PLAN_QUOTA_INVALID');
    }
    if (input.reason.trim().length < 3 || !input.actorUserId) {
      throw new ForbiddenException('PLAN_CHANGE_REQUIRES_ACTOR_AND_REASON');
    }
    if (
      input.priceMinor !== null &&
      (!Number.isInteger(input.priceMinor) || input.priceMinor <= 0)
    ) {
      throw new BadRequestException('PLAN_PRICE_INVALID');
    }
    if (
      input.durationDays !== null &&
      (!Number.isInteger(input.durationDays) || input.durationDays <= 0)
    ) {
      throw new BadRequestException('PLAN_DURATION_INVALID');
    }
    const rows = await this.plans(manager).find({ where: { key: input.key } });
    const version = Math.max(0, ...rows.map((row) => row.version)) + 1;
    return this.plans(manager).save({
      key: input.key,
      quota_per_period: input.quotaPerPeriod,
      price_minor: input.priceMinor,
      duration_days: input.durationDays,
      currency: COMMERCE_CURRENCY,
      active: false,
      version,
      approval_status: 'awaiting_product_approval',
    } as ProPlan);
  }

  /** A plan with no approved price/duration cannot be sold (fail closed). */
  async activatePlan(
    manager: EntityManager,
    key: string,
    actorUserId: string,
    reason: string,
  ): Promise<ProPlan> {
    if (reason.trim().length < 3 || !actorUserId) {
      throw new ForbiddenException('PLAN_ACTIVATION_REQUIRES_REASON');
    }
    const rows = await this.plans(manager).find({ where: { key } });
    const plan = rows.sort((a, b) => b.version - a.version)[0];
    if (!plan) throw new BadRequestException('PLAN_NOT_FOUND');
    if (plan.price_minor === null || plan.duration_days === null) {
      throw new ServiceUnavailableException(
        'PLAN_PRICE_OR_DURATION_NOT_APPROVED',
      );
    }
    plan.active = true;
    plan.approval_status = 'product_approved';
    return this.plans(manager).save(plan);
  }

  async listPlans(manager: EntityManager): Promise<ProPlan[]> {
    return this.plans(manager).find({ where: { active: true } });
  }

  async purchase(
    manager: EntityManager,
    input: {
      userId: string;
      planKey: string;
      orderId: string;
      now?: Date;
    },
  ): Promise<UserSubscription> {
    const now = input.now ?? new Date();
    const policy = await this.policies.effective<ProPolicy>(
      manager,
      'pro',
      now,
    );
    const existing = await this.subscriptions(manager).find({
      where: { user_id: input.userId },
    });
    const duplicate = existing.find(
      (row) =>
        (row.plan_snapshot as { order_id?: string }).order_id === input.orderId,
    );
    if (duplicate) return duplicate;

    // Gap 25 / C-01 option A: a Pro purchase is only valid against a real,
    // server-created order. No simulated success and no client-claimed price.
    const order = await manager
      .getRepository(ConsultationOrder)
      .findOne({ where: { order_id: input.orderId } });
    if (!order || order.user_id !== input.userId) {
      throw new ForbiddenException('ORDER_NOT_FOUND_OR_NOT_OWNED');
    }
    if (order.status !== 'entitlement_consumed') {
      throw new ConflictException('ORDER_NOT_ELIGIBLE_FOR_PRO');
    }

    const rows = await this.plans(manager).find({
      where: { key: input.planKey },
    });
    const plan = rows
      .filter((row) => row.active === true)
      .sort((a, b) => b.version - a.version)[0];
    if (!plan || plan.price_minor === null || plan.duration_days === null) {
      throw new ServiceUnavailableException('PRO_PLAN_NOT_SELLABLE');
    }
    if (order.amount_minor !== plan.price_minor) {
      throw new ConflictException('ORDER_AMOUNT_MISMATCH');
    }
    const active = existing.find(
      (row) => row.status === 'active' && row.ends_at.getTime() > now.getTime(),
    );
    if (active)
      throw new ConflictException('ACTIVE_SUBSCRIPTION_ALREADY_EXISTS');

    if (policy.trial_wiped_on_purchase) {
      await this.trials.wipeOnProPurchase(manager, input.userId, now);
    }
    const endsAt = new Date(
      now.getTime() + plan.duration_days * 24 * 60 * 60 * 1000,
    );
    return this.subscriptions(manager).save({
      user_id: input.userId,
      plan_key: plan.key,
      plan_snapshot: {
        plan_id: plan.plan_id,
        version: plan.version,
        quota_per_period: plan.quota_per_period,
        price_minor: plan.price_minor,
        duration_days: plan.duration_days,
        order_id: input.orderId,
      },
      started_at: now,
      ends_at: endsAt,
      quota_total: plan.quota_per_period,
      quota_used: 0,
      status: 'active',
    } as unknown as UserSubscription);
  }

  /**
   * Purchase Pro Subscription exclusively via YARA Wallet balance.
   * Atomically locks wallet, validates balance, debits wallet,
   * writes immutable ledger entry, and activates Pro subscription.
   */
  async purchaseWithWallet(
    manager: EntityManager,
    input: {
      userId: string;
      planKey: string;
      idempotencyKey: string;
      now?: Date;
    },
  ): Promise<UserSubscription> {
    const now = input.now ?? new Date();
    const policy = await this.policies.effective<ProPolicy>(
      manager,
      'pro',
      now,
    );

    const existing = await this.subscriptions(manager).find({
      where: { user_id: input.userId },
    });
    const active = existing.find(
      (row) => row.status === 'active' && row.ends_at.getTime() > now.getTime(),
    );
    if (active) {
      throw new ConflictException('ACTIVE_SUBSCRIPTION_ALREADY_EXISTS');
    }

    const rows = await this.plans(manager).find({
      where: { key: input.planKey },
    });
    const plan = rows
      .filter((row) => row.active === true)
      .sort((a, b) => b.version - a.version)[0];
    if (!plan || plan.price_minor === null || plan.duration_days === null) {
      throw new ServiceUnavailableException('PRO_PLAN_NOT_SELLABLE');
    }

    // Debit wallet via WalletService with pessimistic lock
    const wallet = await this.wallet.balances(manager, input.userId);
    if (wallet.cash_minor < plan.price_minor) {
      throw new ConflictException({
        error_code: 'INSUFFICIENT_WALLET_BALANCE',
        required_amount_minor: plan.price_minor,
        available_balance_minor: wallet.cash_minor,
        deficit_minor: plan.price_minor - wallet.cash_minor,
        message:
          'موجودی کیف پول شما برای خرید این اشتراک کافی نیست. لطفاً ابتدا کیف پول خود را شارژ فرمایید.',
      });
    }

    const ledgerEntry = await this.wallet.move(manager, {
      userId: input.userId,
      balanceType: 'cash',
      amountMinor: plan.price_minor,
      direction: 'debit',
      reason: 'pro_subscription_purchase',
      referenceType: 'subscription_plan',
      referenceId: plan.plan_id,
      idempotencyKey: `sub_wallet:${input.idempotencyKey}`,
      policySnapshot: { plan_key: plan.key, version: plan.version },
      now,
    });

    if (policy.trial_wiped_on_purchase) {
      await this.trials.wipeOnProPurchase(manager, input.userId, now);
    }

    const endsAt = new Date(
      now.getTime() + plan.duration_days * 24 * 60 * 60 * 1000,
    );
    return this.subscriptions(manager).save({
      user_id: input.userId,
      plan_key: plan.key,
      plan_snapshot: {
        plan_id: plan.plan_id,
        version: plan.version,
        quota_per_period: plan.quota_per_period,
        price_minor: plan.price_minor,
        duration_days: plan.duration_days,
        ledger_entry_id: ledgerEntry.entry_id,
      },
      started_at: now,
      ends_at: endsAt,
      quota_total: plan.quota_per_period,
      quota_used: 0,
      status: 'active',
    } as unknown as UserSubscription);
  }

  /** One unit per eligible ticket; idempotent; no carry-over after expiry. */
  async consumeQuota(
    manager: EntityManager,
    input: {
      userId: string;
      caseId: string;
      idempotencyKey: string;
      now?: Date;
    },
  ): Promise<QuotaConsumption> {
    const now = input.now ?? new Date();
    const existing = await this.consumptions(manager).findOne({
      where: { idempotency_key: input.idempotencyKey },
    });
    if (existing) return existing;

    const subscriptions = await this.subscriptions(manager).find({
      where: { user_id: input.userId, status: 'active' },
    });
    const active = subscriptions.find(
      (row) => row.ends_at.getTime() > now.getTime(),
    );
    if (!active) throw new ConflictException('NO_ACTIVE_PRO_QUOTA');
    if (active.quota_used >= active.quota_total) {
      throw new ConflictException('PRO_QUOTA_EXHAUSTED');
    }
    active.quota_used += 1;
    await this.subscriptions(manager).save(active);
    try {
      return await this.consumptions(manager).save({
        subscription_id: active.subscription_id,
        case_id: input.caseId,
        idempotency_key: input.idempotencyKey,
      } as QuotaConsumption);
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      const winner = await this.consumptions(manager).findOne({
        where: { idempotency_key: input.idempotencyKey },
      });
      if (!winner) throw error;
      return winner;
    }
  }

  /** §4: unused quota expires; it is never moved to the next period. */
  async expire(manager: EntityManager, now = new Date()): Promise<number> {
    const rows = await this.subscriptions(manager).find({
      where: { status: 'active' },
    });
    let expired = 0;
    for (const row of rows) {
      if (row.ends_at.getTime() <= now.getTime()) {
        row.status = 'expired';
        await this.subscriptions(manager).save(row);
        expired += 1;
      }
    }
    return expired;
  }

  async remainingQuota(
    manager: EntityManager,
    userId: string,
    now = new Date(),
  ): Promise<number> {
    const rows = await this.subscriptions(manager).find({
      where: { user_id: userId, status: 'active' },
    });
    return rows
      .filter((row) => row.ends_at.getTime() > now.getTime())
      .reduce((sum, row) => sum + (row.quota_total - row.quota_used), 0);
  }
}
