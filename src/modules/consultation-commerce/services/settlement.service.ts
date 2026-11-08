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
  ProviderEarning,
  ProviderWallet,
  SettlementRun,
} from '../entities/commerce.entity';
import { CommercePolicyService } from './policy.service';
import { isUniqueViolation } from './helpers';

type SettlementPolicy = Record<string, unknown> & {
  interval_days: number | null;
  reserved_minor: number | null;
  calendar_days?: number[];
  appeal_window_hours?: number;
  share_decision_pending?: boolean;
  mode: string;
  earning_trigger: string;
};

/** §6 + §14: per-completed-case earning, 14-day manual settlement, no double pay. */
@Injectable()
export class SettlementService {
  constructor(private readonly policies: CommercePolicyService) {}

  private earnings(manager: EntityManager): Repository<ProviderEarning> {
    return manager.getRepository(ProviderEarning);
  }

  private wallets(manager: EntityManager): Repository<ProviderWallet> {
    return manager.getRepository(ProviderWallet);
  }

  private runs(manager: EntityManager): Repository<SettlementRun> {
    return manager.getRepository(SettlementRun);
  }

  private async ensureWallet(
    manager: EntityManager,
    providerUserId: string,
  ): Promise<ProviderWallet> {
    const existing = await this.wallets(manager).findOne({
      where: { provider_user_id: providerUserId },
    });
    if (existing) return existing;
    try {
      return await this.wallets(manager).save({
        provider_user_id: providerUserId,
        balance_minor: 0,
        settled_minor: 0,
        currency: COMMERCE_CURRENCY,
        updated_at: null,
      } as ProviderWallet);
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      const winner = await this.wallets(manager).findOne({
        where: { provider_user_id: providerUserId },
      });
      if (!winner) throw error;
      return winner;
    }
  }

  /** Only a final answer + completed case creates a fee; once per case. */
  async creditEarning(
    manager: EntityManager,
    input: {
      caseId: string;
      providerUserId: string;
      finalAnswerPresent: boolean;
      caseStatus: string;
      orderPriceSnapshot: Record<string, unknown>;
      now?: Date;
    },
  ): Promise<ProviderEarning | null> {
    if (input.caseStatus !== 'completed' || !input.finalAnswerPresent) {
      throw new BadRequestException('EARNING_ELIGIBILITY_NOT_MET');
    }
    const existing = await this.earnings(manager).findOne({
      where: { case_id: input.caseId },
    });
    if (existing) return existing;
    const amount = input.orderPriceSnapshot.provider_share_minor;
    if (
      typeof amount !== 'number' ||
      !Number.isInteger(amount) ||
      amount <= 0
    ) {
      throw new ServiceUnavailableException('PRICE_SNAPSHOT_MISSING');
    }
    const policy = await this.policies.effective<SettlementPolicy>(
      manager,
      'settlement',
      input.now ?? new Date(),
    );
    const wallet = await this.ensureWallet(manager, input.providerUserId);
    wallet.balance_minor += amount;
    wallet.updated_at = input.now ?? new Date();
    await this.wallets(manager).save(wallet);
    try {
      return await this.earnings(manager).save({
        provider_user_id: input.providerUserId,
        case_id: input.caseId,
        amount_minor: amount,
        rule_snapshot: {
          amount_minor: amount,
          trigger: policy.earning_trigger,
          interval_days: policy.interval_days,
          reserved_minor: policy.reserved_minor,
          captured_at: (input.orderPriceSnapshot.captured_at as string) ?? null,
        },
        status: 'credited',
      } as unknown as ProviderEarning);
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      return this.earnings(manager).findOne({
        where: { case_id: input.caseId },
      });
    }
  }

  /** Step 1-2: build the 14-day report and set aside the reserved balance. */
  async generateRun(
    manager: EntityManager,
    input: {
      providerUserId: string;
      periodEnd: Date;
      now?: Date;
    },
  ): Promise<SettlementRun> {
    const now = input.now ?? new Date();
    const policy = await this.policies.effective<SettlementPolicy>(
      manager,
      'settlement',
      now,
    );
    // Launch-readiness: the converged v2 policy uses a 14/28 CALENDAR and an
    // undecided provider/platform share. The legacy 14-day rolling run must
    // not compute NaN or invent a reserve from null values. Lifecycle is the
    // authoritative settlement path; this legacy generator fails closed.
    if (
      Array.isArray(policy.calendar_days) ||
      policy.interval_days === null ||
      policy.reserved_minor === null ||
      policy.share_decision_pending === true
    ) {
      throw new ServiceUnavailableException(
        'SETTLEMENT_DECISION_PENDING_USE_LIFECYCLE',
      );
    }
    const idempotencyKey = `settlement:${input.providerUserId}:${input.periodEnd.toISOString()}`;
    const existing = await this.runs(manager).findOne({
      where: { idempotency_key: idempotencyKey },
    });
    if (existing) return existing;
    const wallet = await this.ensureWallet(manager, input.providerUserId);
    const gross = wallet.balance_minor;
    const reserved = Math.min(policy.reserved_minor, gross);
    const settleable = Math.max(0, gross - policy.reserved_minor);
    const periodStart = new Date(
      input.periodEnd.getTime() - policy.interval_days * 24 * 60 * 60 * 1000,
    );
    return this.runs(manager).save({
      provider_user_id: input.providerUserId,
      period_start: periodStart,
      period_end: input.periodEnd,
      gross_minor: gross,
      reserved_minor: reserved,
      settleable_minor: settleable,
      status: 'pending_review',
      payment_reference: null,
      confirmed_by: null,
      confirmed_at: null,
      policy_snapshot: {
        interval_days: policy.interval_days,
        reserved_minor: policy.reserved_minor,
        mode: policy.mode,
      },
      idempotency_key: idempotencyKey,
    } as unknown as SettlementRun);
  }

  /** Step 3: finance review. */
  async approveRun(
    manager: EntityManager,
    runId: string,
    actorUserId: string,
    reason: string,
  ): Promise<SettlementRun> {
    if (reason.trim().length < 3 || !actorUserId) {
      throw new ForbiddenException('SETTLEMENT_APPROVAL_REQUIRES_REASON');
    }
    const run = await this.runs(manager).findOne({ where: { run_id: runId } });
    if (!run) throw new BadRequestException('SETTLEMENT_RUN_NOT_FOUND');
    if (run.status === 'paid') return run;
    if (run.status !== 'pending_review') {
      throw new ConflictException('SETTLEMENT_RUN_NOT_PENDING_REVIEW');
    }
    run.status = 'approved';
    return this.runs(manager).save(run);
  }

  /** Steps 4-6: manual bank payment reference, then deduct once (idempotent). */
  async confirmPayment(
    manager: EntityManager,
    input: {
      runId: string;
      actorUserId: string;
      paymentReference: string;
      reason: string;
      now?: Date;
    },
  ): Promise<SettlementRun> {
    if (
      !input.paymentReference ||
      input.paymentReference.trim().length < 3 ||
      input.reason.trim().length < 3
    ) {
      throw new BadRequestException('PAYMENT_REFERENCE_AND_REASON_REQUIRED');
    }
    const run = await this.runs(manager).findOne({
      where: { run_id: input.runId },
    });
    if (!run) throw new BadRequestException('SETTLEMENT_RUN_NOT_FOUND');
    if (run.status === 'paid') return run;
    if (run.status !== 'approved') {
      throw new ConflictException('SETTLEMENT_RUN_NOT_APPROVED');
    }
    const wallet = await this.ensureWallet(manager, run.provider_user_id);
    if (wallet.balance_minor < run.settleable_minor) {
      throw new ConflictException('SETTLEMENT_AMOUNT_EXCEEDS_BALANCE');
    }
    wallet.settled_minor += run.settleable_minor;
    wallet.balance_minor -= run.settleable_minor;
    wallet.updated_at = input.now ?? new Date();
    await this.wallets(manager).save(wallet);
    run.status = 'paid';
    run.payment_reference = input.paymentReference;
    run.confirmed_by = input.actorUserId;
    run.confirmed_at = input.now ?? new Date();
    return this.runs(manager).save(run);
  }

  async providerReport(
    manager: EntityManager,
    providerUserId: string,
  ): Promise<Record<string, unknown>> {
    const wallet = await this.ensureWallet(manager, providerUserId);
    const earnings = await this.earnings(manager).find({
      where: { provider_user_id: providerUserId },
    });
    const runs = await this.runs(manager).find({
      where: { provider_user_id: providerUserId },
    });
    return {
      balance_minor: wallet.balance_minor,
      settled_minor: wallet.settled_minor,
      currency: wallet.currency,
      earning_count: earnings.length,
      earning_total_minor: earnings.reduce(
        (sum, row) => sum + row.amount_minor,
        0,
      ),
      settlement_runs: runs.map((run) => ({
        run_id: run.run_id,
        period_end: run.period_end.toISOString(),
        settleable_minor: run.settleable_minor,
        status: run.status,
      })),
      subscription_price_independent: true,
    };
  }
}
