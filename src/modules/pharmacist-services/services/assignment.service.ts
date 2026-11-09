import {
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { CRON_SCHEDULES } from '../../../common/scheduler/cron-schedules';
import {
  SchedulerFailureReporter,
  runGuardedCron,
} from '../../../common/scheduler/scheduler-failure';

import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';

import { AuditService } from '../../audit/services/audit.service';
import { RlsContextService } from '../../security/services/rls-context.service';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { ServiceCase } from '../../service-case/entities/service-case.entity';
import { CaseWorkflowService } from '../../service-case/services/workflow.service';
import { CaseOutboxService } from '../../service-case/services/outbox.service';
import { OperationalMetricsService } from '../../service-case/services/operational-metrics.service';
import { safeMetadata } from '../../service-case/services/helpers';
import {
  AssignmentAttempt,
  AssignmentOffer,
  PharmacistServiceProfile,
} from '../entities/pharmacist.entity';
import { PharmacistEligibilityService } from './eligibility.service';
import { ConsultationLifecycleService } from '../../consultation-lifecycle/services/lifecycle.service';

/**
 * Explainable assignment engine. Ranking is configurable; an offer expires;
 * acceptance is atomic with the case lock; rejection returns the case to the
 * queue. Two pharmacists cannot accept the same case concurrently.
 */
@Injectable()
export class PharmacistAssignmentService {
  private readonly cronFailures = new SchedulerFailureReporter(
    new Logger(PharmacistAssignmentService.name),
  );

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly eligibility: PharmacistEligibilityService,
    private readonly workflow: CaseWorkflowService,
    private readonly outbox: CaseOutboxService,
    private readonly audit: AuditService,
    private readonly rls: RlsContextService,
    private readonly metrics: OperationalMetricsService,
    private readonly lifecycle: ConsultationLifecycleService,
  ) {}

  /** Re-runnable by a worker: never loses a case with no eligible provider. */
  async assignNext(
    caseId: string,
    now = new Date(),
    existingManager?: EntityManager,
  ): Promise<AssignmentOffer | null> {
    const run = async (
      manager: EntityManager,
    ): Promise<AssignmentOffer | null> => {
      const cases = manager.getRepository(ServiceCase);
      const serviceCase = await cases.findOne({
        where: { case_id: caseId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!serviceCase) throw new NotFoundException('CASE_NOT_FOUND');
      if (serviceCase.status !== 'awaiting_assignment') return null;
      const offers = manager.getRepository(AssignmentOffer);
      const active = await offers.findOne({
        where: { case_id: caseId, status: 'offered' },
      });
      if (active && active.expires_at > now) return active;
      if (active) {
        active.status = 'expired';
        active.resolved_at = now;
        await offers.save(active);
      }
      const config = await this.eligibility.assignmentConfig(manager);
      const profiles = await manager
        .getRepository(PharmacistServiceProfile)
        .find({ where: { accepting_cases: true } });
      const attempts = manager.getRepository(AssignmentAttempt);
      const rejected = await offers.find({
        where: { case_id: caseId, status: 'rejected' },
      });
      const rejectedProviders = new Set(
        rejected.map((row) => row.provider_user_id),
      );
      let best: {
        profile: PharmacistServiceProfile;
        score: number;
        factors: Record<string, unknown>;
      } | null = null;
      for (const profile of profiles) {
        if (rejectedProviders.has(profile.user_id)) {
          await attempts.save(
            attempts.create({
              case_id: caseId,
              provider_user_id: profile.user_id,
              score: 0,
              eligible: false,
              disqualification_code: 'PROVIDER_REJECTED',
              factors: safeMetadata({ previously_rejected: true }),
            }),
          );
          continue;
        }
        const evaluation = await this.eligibility.evaluate(
          manager,
          serviceCase,
          profile,
          config,
          now,
        );
        await this.metrics.increment(manager, 'assignment.attempt');
        await attempts.save(
          attempts.create({
            case_id: caseId,
            provider_user_id: profile.user_id,
            score: evaluation.score,
            eligible: evaluation.eligible,
            disqualification_code: evaluation.disqualificationCode,
            factors: safeMetadata(evaluation.factors),
          }),
        );
        if (!evaluation.eligible) continue;
        const better =
          !best ||
          evaluation.score > best.score ||
          (evaluation.score === best.score &&
            Number(evaluation.factors.active_cases ?? 0) <
              Number(best.factors.active_cases ?? 0)) ||
          (evaluation.score === best.score &&
            Number(evaluation.factors.active_cases ?? 0) ===
              Number(best.factors.active_cases ?? 0) &&
            (profile.last_assigned_at?.getTime() ?? 0) <
              (best.profile.last_assigned_at?.getTime() ?? 0));
        if (better) {
          best = {
            profile,
            score: evaluation.score,
            factors: evaluation.factors,
          };
        }
      }
      if (!best) {
        await this.metrics.increment(manager, 'assignment.attempt');
        await attempts.save(
          attempts.create({
            case_id: caseId,
            provider_user_id: null,
            score: 0,
            eligible: false,
            disqualification_code: 'NO_ELIGIBLE_PROVIDER',
            factors: safeMetadata({ queue_preserved: true }),
          }),
        );
        await this.metrics.increment(manager, 'assignment.failure');
        await this.outbox.enqueue(manager, {
          eventType: 'assignment.queue_waiting',
          caseId,
          recipientUserId: serviceCase.owner_user_id,
          dedupeKey: `${caseId}:queue-waiting:${now.toISOString().slice(0, 16)}`,
          payload: safeMetadata({
            case_id: caseId,
            status: serviceCase.status,
          }),
        });
        return null;
      }
      const selected: {
        profile: PharmacistServiceProfile;
        score: number;
        factors: Record<string, unknown>;
      } = best;
      const offer = await offers.save(
        offers.create({
          case_id: caseId,
          provider_user_id: selected.profile.user_id,
          provider_profile_id: selected.profile.provider_profile_id,
          status: 'offered',
          score: selected.score,
          selection_reason: safeMetadata(selected.factors),
          manual: false,
          rejection_reason: null,
          expires_at: new Date(now.getTime() + config.offerTtlMinutes * 60_000),
          resolved_at: null,
        }),
      );
      selected.profile.last_assigned_at = now;
      await manager
        .getRepository(PharmacistServiceProfile)
        .save(selected.profile);
      await this.audit.log({
        entityManager: manager,
        entityType: 'assignment_offer',
        entityId: offer.offer_id,
        action: 'pharmacist.assigned',
        userId: selected.profile.user_id,
        payload: safeMetadata({
          case_id: caseId,
          offer_id: offer.offer_id,
          score: selected.score,
        }),
      });
      await this.outbox.enqueue(manager, {
        eventType: 'pharmacist.assigned',
        caseId,
        recipientUserId: selected.profile.user_id,
        dedupeKey: `${caseId}:offer:${offer.offer_id}`,
        payload: safeMetadata({ case_id: caseId, offer_id: offer.offer_id }),
      });
      return offer;
    };
    if (existingManager) return run(existingManager);
    return this.rls.withService('pharmacist-ops', run);
  }

  private async lockOfferAndCase(
    manager: EntityManager,
    caseId: string,
    actorUserId: string,
    offerId: string | undefined,
    now: Date,
  ): Promise<{ serviceCase: ServiceCase; offer: AssignmentOffer }> {
    const cases = manager.getRepository(ServiceCase);
    const serviceCase = await cases.findOne({
      where: { case_id: caseId },
      lock: { mode: 'pessimistic_write' },
    });
    if (!serviceCase) throw new NotFoundException('CASE_NOT_FOUND');
    const offers = manager.getRepository(AssignmentOffer);
    const offer = await offers.findOne({
      where: offerId
        ? { offer_id: offerId, case_id: caseId }
        : { case_id: caseId, status: 'offered' },
      lock: { mode: 'pessimistic_write' },
    });
    if (!offer || offer.provider_user_id !== actorUserId) {
      throw new ForbiddenException('OFFER_NOT_FOR_ACTOR');
    }
    if (offer.status !== 'offered') {
      throw new ConflictException('OFFER_ALREADY_RESOLVED');
    }
    if (offer.expires_at <= now) {
      throw new ConflictException('OFFER_EXPIRED');
    }
    return { serviceCase, offer };
  }

  async accept(
    caseId: string,
    actor: AuthenticatedUser,
    offerId?: string,
    now: Date = new Date(),
  ): Promise<ServiceCase> {
    const accepted = await this.rls.withService(
      'pharmacist-ops',
      async (manager) => {
        const { serviceCase, offer } = await this.lockOfferAndCase(
          manager,
          caseId,
          actor.user_id,
          offerId,
          now,
        );
        if (serviceCase.status !== 'awaiting_assignment') {
          throw new ConflictException('CASE_NOT_AWAITING_ASSIGNMENT');
        }
        // Re-check LIVE eligibility at acceptance: verification can be revoked.
        const config = await this.eligibility.assignmentConfig(manager);
        const profile = await manager
          .getRepository(PharmacistServiceProfile)
          .findOne({ where: { user_id: actor.user_id } });
        if (!profile) throw new ForbiddenException('PROVIDER_PROFILE_MISSING');
        const evaluation = await this.eligibility.evaluate(
          manager,
          serviceCase,
          profile,
          config,
          now,
        );
        if (!evaluation.eligible) {
          throw new ForbiddenException(
            evaluation.disqualificationCode ?? 'PROVIDER_NOT_ELIGIBLE',
          );
        }
        const offers = manager.getRepository(AssignmentOffer);
        offer.status = 'accepted';
        offer.resolved_at = now;
        await offers.save(offer);
        const competing = await offers.find({
          where: { case_id: caseId, status: 'offered' },
        });
        for (const row of competing) {
          row.status = 'superseded';
          row.resolved_at = now;
          await offers.save(row);
        }
        // Launch-readiness: lifecycle timing starts when the provider starts
        // the chat, NOT at acceptance. No legacy first/final SLA clocks here.
        const updated = await this.workflow.transition({
          manager,
          caseId,
          to: 'accepted',
          actor,
          actorKind: 'provider',
          serviceContext: true,
          proof: { assignmentOfferValid: true },
          assignedProviderUserId: actor.user_id,
          acceptedAt: now,
          firstResponseDueAt: null,
          finalAnswerDueAt: null,
          slaWarningAt: null,
        });
        await this.audit.log({
          entityManager: manager,
          entityType: 'assignment_offer',
          entityId: offer.offer_id,
          action: 'case.accepted',
          userId: actor.user_id,
          payload: safeMetadata({ case_id: caseId, offer_id: offer.offer_id }),
        });
        // Atomic with the acceptance: one pending order -> exactly one
        // entitlement consumption, under the same RLS service context.
        await this.lifecycle.consumeOnAcceptanceWithinTransaction(
          manager,
          caseId,
        );
        return updated;
      },
    );
    // Launch-readiness: consumption is INSIDE the acceptance transaction.
    // If it fails, the whole acceptance rolls back; no half-charged case.
    return accepted;
  }

  async reject(
    caseId: string,
    actor: AuthenticatedUser,
    reason: string,
    offerId?: string,
    now: Date = new Date(),
  ): Promise<{ caseId: string; status: string }> {
    if (!reason.trim())
      throw new ConflictException('REJECTION_REASON_REQUIRED');
    return this.rls.withService('pharmacist-ops', async (manager) => {
      const { serviceCase, offer } = await this.lockOfferAndCase(
        manager,
        caseId,
        actor.user_id,
        offerId,
        now,
      );
      const offers = manager.getRepository(AssignmentOffer);
      offer.status = 'rejected';
      offer.rejection_reason = reason.trim();
      offer.resolved_at = now;
      await offers.save(offer);
      const attempts = manager.getRepository(AssignmentAttempt);
      await attempts.save(
        attempts.create({
          case_id: caseId,
          provider_user_id: actor.user_id,
          score: offer.score,
          eligible: false,
          disqualification_code: 'PROVIDER_REJECTED',
          factors: safeMetadata({ offer_id: offer.offer_id }),
        }),
      );
      await this.audit.log({
        entityManager: manager,
        entityType: 'assignment_offer',
        entityId: offer.offer_id,
        action: 'assignment.rejected',
        userId: actor.user_id,
        payload: safeMetadata({ case_id: caseId, reason_code: 'provided' }),
      });
      // Controlled reassignment: a rejected case is NEVER lost. Reuse THIS
      // transaction (the caller already holds the case row lock).
      await this.assignNext(caseId, now, manager);
      return { caseId, status: serviceCase.status };
    });
  }

  @Cron(CRON_SCHEDULES.assignmentRetryQueue)
  async retryQueueCron(): Promise<number> {
    return runGuardedCron(this.cronFailures, 'assignment-retry-queue', 0, () =>
      this.retryQueue(),
    );
  }

  /** Recovery sweep: a paid case can never be silently lost from the queue. */
  async retryQueue(): Promise<number> {
    const caseIds = await this.rls.withService('pharmacist-ops', (manager) =>
      manager
        .getRepository(ServiceCase)
        .createQueryBuilder('c')
        .select('c.case_id', 'case_id')
        .where('c.status = :status', { status: 'awaiting_assignment' })
        .getRawMany<{ case_id: string }>(),
    );
    let processed = 0;
    for (const row of caseIds) {
      await this.assignNext(row.case_id);
      processed += 1;
    }
    await this.expireOffers();
    return processed;
  }

  async expireOffers(now = new Date()): Promise<number> {
    return this.rls.withService('pharmacist-ops', async (manager) => {
      const repo = manager.getRepository(AssignmentOffer);
      const expired = await repo.find({ where: { status: 'offered' } });
      let count = 0;
      for (const offer of expired) {
        if (offer.expires_at > now) continue;
        offer.status = 'expired';
        offer.resolved_at = now;
        await this.metrics.increment(manager, 'assignment.offer_expired');
        await repo.save(offer);
        count += 1;
        // Best-effort re-offer. Any failure leaves the case in the queue.
        await this.assignNext(offer.case_id, now, manager);
      }
      return count;
    });
  }
}
