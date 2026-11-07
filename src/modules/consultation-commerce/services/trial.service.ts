import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { EntityManager, Repository } from 'typeorm';

import { type ServiceTypeKey } from '../constants';
import {
  FreeTrialQuota,
  TrialAllocation,
  TrialConsumption,
} from '../entities/commerce.entity';
import { CommercePolicyService } from './policy.service';
import { isUniqueViolation } from './helpers';

type TrialPolicy = Record<string, unknown> & {
  initial_count: number;
  pharmacist_enabled: boolean;
  doctor_enabled: boolean;
  explicit_choice_required: boolean;
};

/** §2: two lifetime chances; never money, never auto-consumed, Pro wipes them. */
@Injectable()
export class FreeTrialService {
  constructor(private readonly policies: CommercePolicyService) {}

  private quotas(manager: EntityManager): Repository<FreeTrialQuota> {
    return manager.getRepository(FreeTrialQuota);
  }

  private consumptions(manager: EntityManager): Repository<TrialConsumption> {
    return manager.getRepository(TrialConsumption);
  }

  private allocations(manager: EntityManager): Repository<TrialAllocation> {
    return manager.getRepository(TrialAllocation);
  }

  /** Existing users keep their quota when the admin changes the initial count. */
  async ensureQuota(
    manager: EntityManager,
    userId: string,
    now = new Date(),
  ): Promise<FreeTrialQuota> {
    const existing = await this.quotas(manager).findOne({
      where: { user_id: userId },
    });
    if (existing) return existing;
    const policy = await this.policies.effective<TrialPolicy>(
      manager,
      'trial',
      now,
    );
    try {
      return await this.quotas(manager).save({
        user_id: userId,
        initial_count: policy.initial_count,
        remaining_count: policy.initial_count,
        wiped_by_pro: false,
        wiped_at: null,
      } as FreeTrialQuota);
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      const winner = await this.quotas(manager).findOne({
        where: { user_id: userId },
      });
      if (!winner) throw error;
      return winner;
    }
  }

  async consume(
    manager: EntityManager,
    input: {
      userId: string;
      caseId: string;
      serviceTypeKey: ServiceTypeKey;
      explicitChoice: string;
      idempotencyKey: string;
      now?: Date;
    },
  ): Promise<TrialConsumption> {
    const now = input.now ?? new Date();
    const policy = await this.policies.effective<TrialPolicy>(
      manager,
      'trial',
      now,
    );
    if (
      policy.explicit_choice_required &&
      input.explicitChoice !== 'free_trial'
    ) {
      throw new BadRequestException(
        'TRIAL_CONSUMPTION_REQUIRES_EXPLICIT_CHOICE',
      );
    }
    const enabled =
      input.serviceTypeKey === 'pharmacist'
        ? policy.pharmacist_enabled
        : policy.doctor_enabled;
    if (!enabled) {
      throw new ForbiddenException(
        `TRIAL_DISABLED_FOR_SERVICE_TYPE: ${input.serviceTypeKey}`,
      );
    }
    const existing = await this.consumptions(manager).findOne({
      where: { idempotency_key: input.idempotencyKey },
    });
    if (existing) return existing;

    const quota = await this.ensureQuota(manager, input.userId, now);
    if (quota.wiped_by_pro) {
      throw new ConflictException('TRIAL_WIPED_BY_PRO_PURCHASE');
    }
    if (quota.remaining_count <= 0) {
      throw new ConflictException('NO_FREE_TRIAL_REMAINING');
    }
    quota.remaining_count -= 1;
    await this.quotas(manager).save(quota);
    try {
      return await this.consumptions(manager).save({
        user_id: input.userId,
        case_id: input.caseId,
        service_type_key: input.serviceTypeKey,
        idempotency_key: input.idempotencyKey,
        restored_at: null,
        restore_reason: null,
      } as TrialConsumption);
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      const winner = await this.consumptions(manager).findOne({
        where: { idempotency_key: input.idempotencyKey },
      });
      if (!winner) throw error;
      return winner;
    }
  }

  /** §5: one chance back on an approved complaint, unless Pro was purchased. */
  async restore(
    manager: EntityManager,
    input: {
      userId: string;
      consumptionId: string;
      reason: string;
      now?: Date;
    },
  ): Promise<TrialConsumption> {
    const now = input.now ?? new Date();
    if (input.reason.trim().length < 3) {
      throw new BadRequestException('RESTORE_REASON_REQUIRED');
    }
    const consumption = await this.consumptions(manager).findOne({
      where: { consumption_id: input.consumptionId },
    });
    if (!consumption || consumption.user_id !== input.userId) {
      throw new BadRequestException('TRIAL_CONSUMPTION_NOT_FOUND');
    }
    if (consumption.restored_at) return consumption;
    const quota = await this.ensureQuota(manager, input.userId, now);
    if (quota.wiped_by_pro) {
      throw new ConflictException('TRIAL_RESTORE_BLOCKED_AFTER_PRO');
    }
    if (quota.remaining_count >= quota.initial_count) {
      throw new ConflictException('TRIAL_QUOTA_ALREADY_FULL');
    }
    quota.remaining_count += 1;
    await this.quotas(manager).save(quota);
    consumption.restored_at = now;
    consumption.restore_reason = input.reason;
    return this.consumptions(manager).save(consumption);
  }

  /** §2 + §4: first Pro purchase removes remaining trials permanently. */
  async wipeOnProPurchase(
    manager: EntityManager,
    userId: string,
    now = new Date(),
  ): Promise<FreeTrialQuota> {
    const quota = await this.ensureQuota(manager, userId, now);
    if (quota.wiped_by_pro) return quota;
    quota.remaining_count = 0;
    quota.wiped_by_pro = true;
    quota.wiped_at = now;
    return this.quotas(manager).save(quota);
  }

  /** §2: manual allocation only with an admin actor + reason + idempotency. */
  async manualAllocate(
    manager: EntityManager,
    input: {
      userId: string;
      count: number;
      actorUserId: string;
      reason: string;
      idempotencyKey: string;
      now?: Date;
    },
  ): Promise<TrialAllocation> {
    if (!Number.isInteger(input.count) || input.count <= 0) {
      throw new BadRequestException('ALLOCATION_COUNT_INVALID');
    }
    if (input.reason.trim().length < 3 || !input.actorUserId) {
      throw new ForbiddenException('ALLOCATION_REQUIRES_ACTOR_AND_REASON');
    }
    const existing = await this.allocations(manager).findOne({
      where: { idempotency_key: input.idempotencyKey },
    });
    if (existing) return existing;
    const quota = await this.ensureQuota(
      manager,
      input.userId,
      input.now ?? new Date(),
    );
    if (quota.wiped_by_pro) {
      throw new ConflictException('TRIAL_WIPED_BY_PRO_PURCHASE');
    }
    quota.initial_count += input.count;
    quota.remaining_count += input.count;
    await this.quotas(manager).save(quota);
    return this.allocations(manager).save({
      user_id: input.userId,
      count: input.count,
      actor_user_id: input.actorUserId,
      reason: input.reason,
      idempotency_key: input.idempotencyKey,
    } as TrialAllocation);
  }

  async history(
    manager: EntityManager,
    userId: string,
  ): Promise<{ quota: FreeTrialQuota; consumptions: TrialConsumption[] }> {
    return {
      quota: await this.ensureQuota(manager, userId),
      consumptions: await this.consumptions(manager).find({
        where: { user_id: userId },
      }),
    };
  }
}
