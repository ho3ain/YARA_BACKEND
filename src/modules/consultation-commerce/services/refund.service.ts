import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { EntityManager, Repository } from 'typeorm';

import {
  ConsultationOrder,
  ConsultationRefund,
  QuotaConsumption,
  TrialConsumption,
  UserSubscription,
} from '../entities/commerce.entity';
import { CommercePolicyService } from './policy.service';
import { FreeTrialService } from './trial.service';
import { WalletService } from './wallet.service';

type RefundPolicy = Record<string, unknown> & {
  automatic_refunds_enabled: boolean;
  approval_required: boolean;
  reason_required: boolean;
};

export interface RefundInput {
  orderId?: string | null;
  caseId: string;
  userId: string;
  reason: string;
  actorUserId: string;
  automatic?: boolean;
  idempotencyKey: string;
  now?: Date;
}

/** §5 + §13 + §14: refund by purchase type, never double-consume a service. */
@Injectable()
export class RefundService {
  constructor(
    private readonly policies: CommercePolicyService,
    private readonly trials: FreeTrialService,
    private readonly wallet: WalletService,
  ) {}

  private orders(manager: EntityManager): Repository<ConsultationOrder> {
    return manager.getRepository(ConsultationOrder);
  }

  private refunds(manager: EntityManager): Repository<ConsultationRefund> {
    return manager.getRepository(ConsultationRefund);
  }

  async refund(
    manager: EntityManager,
    input: RefundInput,
  ): Promise<ConsultationRefund> {
    const now = input.now ?? new Date();
    if (input.reason.trim().length < 3 || !input.actorUserId) {
      throw new ForbiddenException('REFUND_REQUIRES_APPROVER_AND_REASON');
    }
    const existing = await this.refunds(manager).findOne({
      where: { idempotency_key: input.idempotencyKey },
    });
    if (existing) return existing;

    return manager.transaction(async (tx) => {
      const policy = await this.policies.effective<RefundPolicy>(
        tx,
        'refund',
        now,
      );
      if (input.automatic === true && !policy.automatic_refunds_enabled) {
        throw new ConflictException('AUTOMATIC_REFUND_DISABLED_BY_POLICY');
      }
      const order = input.orderId
        ? await this.orders(tx).findOne({ where: { order_id: input.orderId } })
        : await this.orders(tx).findOne({ where: { case_id: input.caseId } });
      if (!order || order.user_id !== input.userId) {
        throw new BadRequestException('ORDER_NOT_FOUND_FOR_REFUND');
      }
      if (order.status === 'refunded') {
        throw new ConflictException('ORDER_ALREADY_REFUNDED');
      }

      let result = 'blocked';
      let amountMinor: number | null = null;
      if (order.method === 'cash' || order.method === 'compensatory') {
        amountMinor = order.amount_minor;
        await this.wallet.move(tx, {
          userId: input.userId,
          balanceType: order.method === 'cash' ? 'cash' : 'compensatory',
          amountMinor,
          direction: 'credit',
          reason: 'approved_consultation_refund',
          referenceType: 'consultation_refund',
          referenceId: null,
          idempotencyKey: `refund-credit:${input.idempotencyKey}`,
          policySnapshot: order.policy_snapshot,
          now,
        });
        result = order.method === 'cash' ? 'cash' : 'compensatory';
      } else if (order.method === 'free_trial') {
        const consumption = await tx
          .getRepository(TrialConsumption)
          .findOne({ where: { case_id: input.caseId } });
        if (consumption) {
          await this.trials.restore(tx, {
            userId: input.userId,
            consumptionId: consumption.consumption_id,
            reason: input.reason,
            now,
          });
          result = 'trial';
        }
      } else if (order.method === 'pro_quota') {
        const consumption = await tx
          .getRepository(QuotaConsumption)
          .findOne({ where: { case_id: input.caseId } });
        const subscription = consumption
          ? await tx.getRepository(UserSubscription).findOne({
              where: { subscription_id: consumption.subscription_id },
            })
          : null;
        if (
          subscription &&
          subscription.status === 'active' &&
          subscription.ends_at.getTime() > now.getTime()
        ) {
          subscription.quota_used = Math.max(0, subscription.quota_used - 1);
          await tx.getRepository(UserSubscription).save(subscription);
          result = 'pro_quota';
        } else {
          // §15: compensation rule after subscription expiry is NOT decided.
          result = 'blocked';
        }
      }

      order.status = 'refunded';
      await this.orders(tx).save(order);
      return this.refunds(tx).save({
        order_id: order.order_id,
        case_id: input.caseId,
        method: order.method,
        result,
        amount_minor: amountMinor,
        reason: input.reason,
        approved_by: input.actorUserId,
        automatic: input.automatic === true,
        idempotency_key: input.idempotencyKey,
      } as unknown as ConsultationRefund);
    });
  }
}
