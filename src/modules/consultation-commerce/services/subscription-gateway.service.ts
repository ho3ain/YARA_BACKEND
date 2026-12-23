import {
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { ServiceCase } from '../../service-case/entities/service-case.entity';
import {
  ProPlan,
  QuotaConsumption,
  UserSubscription,
} from '../entities/commerce.entity';
import { CommercePolicyService } from './policy.service';
import { SubscriptionService } from './subscription.service';

type ProPolicy = Record<string, unknown> & { pharmacist_only: boolean };

/**
 * C-01 option A / gap 22: ONE gateway behind both the legacy subscription
 * routes and the new commerce admin namespace. No duplicate business logic,
 * no 501, no feature flag. All decisions come from versioned policies.
 */
@Injectable()
export class SubscriptionGatewayService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly subscriptions: SubscriptionService,
    private readonly policies: CommercePolicyService,
  ) {}

  async plans(): Promise<ProPlan[]> {
    return this.dataSource.transaction((manager) =>
      this.subscriptions.listPlans(manager),
    );
  }

  async subscribe(
    actor: AuthenticatedUser,
    input: { planKey: string; orderId: string },
  ): Promise<UserSubscription> {
    return this.dataSource.transaction((manager) =>
      this.subscriptions.purchase(manager, {
        userId: actor.user_id,
        planKey: input.planKey,
        orderId: input.orderId,
      }),
    );
  }

  async subscribeWithWallet(
    actor: AuthenticatedUser,
    input: { planKey: string; idempotencyKey: string },
  ): Promise<UserSubscription> {
    return this.dataSource.transaction((manager) =>
      this.subscriptions.purchaseWithWallet(manager, {
        userId: actor.user_id,
        planKey: input.planKey,
        idempotencyKey: input.idempotencyKey,
      }),
    );
  }

  async caseStatus(
    actor: AuthenticatedUser,
    caseId: string,
  ): Promise<Record<string, unknown>> {
    return this.dataSource.transaction(async (manager) => {
      const serviceCase = await manager
        .getRepository(ServiceCase)
        .findOne({ where: { case_id: caseId } });
      if (!serviceCase) throw new NotFoundException('CASE_NOT_FOUND');
      if (
        serviceCase.owner_user_id !== actor.user_id &&
        serviceCase.patient_user_id !== actor.user_id
      ) {
        throw new ForbiddenException('CROSS_PATIENT_ACCESS_DENIED');
      }
      const remaining = await this.subscriptions.remainingQuota(
        manager,
        actor.user_id,
      );
      const consumption = await manager
        .getRepository(QuotaConsumption)
        .findOne({ where: { case_id: caseId } });
      return {
        case_id: caseId,
        eligible: remaining > 0,
        remaining_quota: remaining,
        quota_consumed: consumption !== null,
      };
    });
  }

  async consumeCaseQuota(
    actor: AuthenticatedUser,
    caseId: string,
    idempotencyKey: string,
  ): Promise<QuotaConsumption> {
    return this.dataSource.transaction(async (manager) => {
      const serviceCase = await manager
        .getRepository(ServiceCase)
        .findOne({ where: { case_id: caseId } });
      if (!serviceCase) throw new NotFoundException('CASE_NOT_FOUND');
      if (
        serviceCase.owner_user_id !== actor.user_id &&
        serviceCase.patient_user_id !== actor.user_id
      ) {
        throw new ForbiddenException('CROSS_PATIENT_ACCESS_DENIED');
      }
      return this.subscriptions.consumeQuota(manager, {
        userId: actor.user_id,
        caseId,
        idempotencyKey,
      });
    });
  }

  async serviceTypeDescriptor(): Promise<Record<string, unknown>> {
    return this.dataSource.transaction(async (manager) => {
      const policy = await this.policies.effective<ProPolicy>(manager, 'pro');
      return {
        service_type_key: 'subscription',
        supported: true,
        pharmacist_only: policy.pharmacist_only,
        plans: await this.subscriptions.listPlans(manager),
      };
    });
  }

  requireGateway(): void {
    // Kept explicit so a missing provider fails closed instead of silently
    // returning a stubbed success.
    if (!this.dataSource) {
      throw new ServiceUnavailableException(
        'SUBSCRIPTION_GATEWAY_NOT_CONFIGURED',
      );
    }
  }
}
