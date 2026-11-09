import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';

import { AuditService } from '../../audit/services/audit.service';
import { RlsContextService } from '../../security/services/rls-context.service';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import {
  findTransition,
  type CaseActorKind,
  type CaseStatus,
  type TransitionPrecondition,
} from '../constants';
import {
  ServiceCase,
  WorkflowTransition,
  CaseTimelineEntry,
} from '../entities/service-case.entity';
import { CaseOutboxService } from './outbox.service';
import { OperationalMetricsService } from './operational-metrics.service';
import { safeMetadata } from './helpers';
import {
  CASE_COMPLETION_HOOK,
  type CaseCompletionHook,
} from '../hooks/case-completion-hook';

export interface TransitionProof {
  pricingConfigured?: boolean;
  paymentVerified?: boolean;
  assignmentOfferValid?: boolean;
  finalAnswerPresent?: boolean;
  referralRecorded?: boolean;
  refundConfirmed?: boolean;
  unpaid?: boolean;
  adminOverrideReason?: string;
}

export interface TransitionInput {
  caseId: string;
  to: CaseStatus;
  actor: AuthenticatedUser;
  /** Server-selected actor kind; never a client claim. */
  actorKind: CaseActorKind;
  reason?: string | null;
  correlationId?: string | null;
  proof?: TransitionProof;
  manager?: EntityManager;
  /** Admin/worker callers already run inside a named RLS service context. */
  serviceContext?: boolean;
  assignedProviderUserId?: string | null;
  paymentId?: string | null;
  referralId?: string | null;
  finalAnswerMessageId?: string | null;
  submittedAt?: Date | null;
  acceptedAt?: Date | null;
  firstResponseAt?: Date | null;
  resolvedAt?: Date | null;
  acceptanceDueAt?: Date | null;
  firstResponseDueAt?: Date | null;
  finalAnswerDueAt?: Date | null;
  patientReplyDueAt?: Date | null;
  slaWarningAt?: Date | null;
  followUpCount?: number;
  // Consolidated consultation lifecycle (migration 1799900002004).
  chatStartedAt?: Date | null;
  chatExpiresAt?: Date | null;
  closedAt?: Date | null;
  closeReasonCode?: string | null;
  closeReasonNote?: string | null;
  endRequestedAt?: Date | null;
  endRequestedBy?: string | null;
  endConfirmedAt?: Date | null;
  appealDeadlineAt?: Date | null;
  accessExpiresAt?: Date | null;
  responseCycleStartedAt?: Date | null;
  responseCycleDueAt?: Date | null;
  lastPatientMessageAt?: Date | null;
  lastProviderResponseAt?: Date | null;
  acceptanceExpiredAt?: Date | null;
  autoClosed?: boolean;
  auditEvent?: string;
  /**
   * Launch-readiness: lifecycle-owned completions create their own idempotent
   * earning through ConsultationLifecycleService. The legacy completion hook
   * must not run for those transitions or a second earning would be created.
   */
  skipLegacyCompletionHook?: boolean;
}

/**
 * THE transition service. Every state change is validated, locked, atomic,
 * audited in the same transaction and (when applicable) published through the
 * transactional outbox. A plain repository .save() is never a status change.
 */
@Injectable()
export class CaseWorkflowService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly audit: AuditService,
    private readonly rls: RlsContextService,
    private readonly outbox: CaseOutboxService,
    private readonly metrics: OperationalMetricsService,
    @Optional()
    @Inject(CASE_COMPLETION_HOOK)
    private readonly completionHook?: CaseCompletionHook,
  ) {}

  private assertPrecondition(
    precondition: TransitionPrecondition,
    proof: TransitionProof,
  ): void {
    const satisfied: Record<TransitionPrecondition, boolean> = {
      none: true,
      pricing_configured: proof.pricingConfigured === true,
      payment_verified: proof.paymentVerified === true,
      assignment_offer_valid: proof.assignmentOfferValid === true,
      final_answer_present: proof.finalAnswerPresent === true,
      referral_recorded: proof.referralRecorded === true,
      refund_confirmed: proof.refundConfirmed === true,
      unpaid: proof.unpaid === true,
      admin_override_reason:
        typeof proof.adminOverrideReason === 'string' &&
        proof.adminOverrideReason.trim().length > 0,
    };
    if (!satisfied[precondition]) {
      throw new ForbiddenException(
        `TRANSITION_PRECONDITION_FAILED: ${precondition}`,
      );
    }
  }

  async transition(input: TransitionInput): Promise<ServiceCase> {
    const run = async (manager: EntityManager): Promise<ServiceCase> => {
      if (!input.serviceContext) {
        await this.rls.applyActor(manager, input.actor.user_id);
      }
      const cases = manager.getRepository(ServiceCase);
      const current = await cases.findOne({
        where: { case_id: input.caseId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!current) throw new NotFoundException('CASE_NOT_FOUND');

      // Retrying an already-applied transition is an idempotent replay (but
      // authorization has already been checked by the caller).
      if (current.status === input.to) {
        return current;
      }
      const rule = findTransition(current.status, input.to, input.actorKind);
      if (!rule) {
        await this.metrics.increment(manager, 'case.transition_failed');
        throw new ForbiddenException(
          `INVALID_TRANSITION: ${current.status} -> ${input.to} by ${input.actorKind}`,
        );
      }
      this.assertPrecondition(rule.precondition, input.proof ?? {});

      const now = new Date();
      const changes: Partial<ServiceCase> = {
        status: input.to,
        version: current.version + 1,
        updated_at: now,
      };
      if (input.assignedProviderUserId !== undefined)
        changes.assigned_provider_user_id = input.assignedProviderUserId;
      if (input.paymentId !== undefined) changes.payment_id = input.paymentId;
      if (input.referralId !== undefined)
        changes.referral_id = input.referralId;
      if (input.finalAnswerMessageId !== undefined)
        changes.final_answer_message_id = input.finalAnswerMessageId;
      if (input.submittedAt !== undefined)
        changes.submitted_at = input.submittedAt;
      if (input.acceptedAt !== undefined)
        changes.accepted_at = input.acceptedAt;
      if (input.firstResponseAt !== undefined)
        changes.first_response_at = input.firstResponseAt;
      if (input.resolvedAt !== undefined)
        changes.resolved_at = input.resolvedAt;
      if (input.acceptanceDueAt !== undefined)
        changes.acceptance_due_at = input.acceptanceDueAt;
      if (input.firstResponseDueAt !== undefined)
        changes.first_response_due_at = input.firstResponseDueAt;
      if (input.finalAnswerDueAt !== undefined)
        changes.final_answer_due_at = input.finalAnswerDueAt;
      if (input.patientReplyDueAt !== undefined)
        changes.patient_reply_due_at = input.patientReplyDueAt;
      if (input.slaWarningAt !== undefined)
        changes.sla_warning_at = input.slaWarningAt;
      if (input.followUpCount !== undefined)
        changes.follow_up_count = input.followUpCount;
      if (input.chatStartedAt !== undefined)
        changes.chat_started_at = input.chatStartedAt;
      if (input.chatExpiresAt !== undefined)
        changes.chat_expires_at = input.chatExpiresAt;
      if (input.closedAt !== undefined) changes.closed_at = input.closedAt;
      if (input.closeReasonCode !== undefined)
        changes.close_reason_code = input.closeReasonCode;
      if (input.closeReasonNote !== undefined)
        changes.close_reason_note = input.closeReasonNote;
      if (input.endRequestedAt !== undefined)
        changes.end_requested_at = input.endRequestedAt;
      if (input.endRequestedBy !== undefined)
        changes.end_requested_by = input.endRequestedBy;
      if (input.endConfirmedAt !== undefined)
        changes.end_confirmed_at = input.endConfirmedAt;
      if (input.appealDeadlineAt !== undefined)
        changes.appeal_deadline_at = input.appealDeadlineAt;
      if (input.accessExpiresAt !== undefined)
        changes.access_expires_at = input.accessExpiresAt;
      if (input.responseCycleStartedAt !== undefined)
        changes.response_cycle_started_at = input.responseCycleStartedAt;
      if (input.responseCycleDueAt !== undefined)
        changes.response_cycle_due_at = input.responseCycleDueAt;
      if (input.lastPatientMessageAt !== undefined)
        changes.last_patient_message_at = input.lastPatientMessageAt;
      if (input.lastProviderResponseAt !== undefined)
        changes.last_provider_response_at = input.lastProviderResponseAt;
      if (input.acceptanceExpiredAt !== undefined)
        changes.acceptance_expired_at = input.acceptanceExpiredAt;
      if (input.autoClosed !== undefined)
        changes.auto_closed = input.autoClosed;
      if (input.to === 'completed') changes.completed_at = now;
      if (input.to === 'answered' || input.to === 'referred')
        changes.resolved_at = now;
      // BOOT-SWEEP-001/002: SYSTEM_ACTOR is a synthetic principal, NOT an
      // auth.users row. Writing it into any FK-constrained actor column
      // produced `service_cases_cancelled_by_fkey` and
      // `workflow_transitions_actor_user_id_fkey` violations, a 500 from
      // POST /consultation-lifecycle/admin/sweep and an ERROR-level sweep
      // failure. A system-driven transition has NO human actor: all nullable
      // actor columns become NULL, while actor_kind='system' stays the
      // authoritative attribution. Human/admin/provider transitions keep
      // their verified actor id unchanged.
      const isSystemTransition = input.actorKind === 'system';
      const humanActorId = isSystemTransition ? null : input.actor.user_id;
      if (input.to === 'cancelled') {
        changes.cancelled_by = humanActorId;
        changes.cancellation_reason = input.reason ?? null;
      }

      // Optimistic version guard IN ADDITION to the row lock: a stale writer
      // can never overwrite a committed concurrent transition.
      const result = await manager
        .createQueryBuilder()
        .update(ServiceCase)
        .set(changes)
        .where('case_id = :caseId AND version = :version', {
          caseId: input.caseId,
          version: current.version,
        })
        .execute();
      if (result.affected !== 1) {
        await this.metrics.increment(manager, 'case.transition_failed');
        throw new ConflictException('CASE_CONCURRENT_MODIFICATION');
      }
      await this.metrics.increment(manager, 'case.transition');

      const transitions = manager.getRepository(WorkflowTransition);
      await transitions.save(
        transitions.create({
          case_id: input.caseId,
          from_status: current.status,
          to_status: input.to,
          actor_user_id: humanActorId,
          actor_kind: input.actorKind,
          reason: input.reason ?? null,
          correlation_id: input.correlationId ?? null,
        }),
      );
      const timeline = manager.getRepository(CaseTimelineEntry);
      await timeline.save(
        timeline.create({
          case_id: input.caseId,
          event_type: input.auditEvent ?? rule.auditEvent,
          actor_user_id: humanActorId,
          from_status: current.status,
          to_status: input.to,
          metadata: safeMetadata({
            transition: `${current.status}:${input.to}`,
            actor_kind: input.actorKind,
            reason_code: input.reason ? 'provided' : null,
          }),
        }),
      );
      await this.audit.log({
        entityManager: manager,
        entityType: 'service_case',
        entityId: input.caseId,
        action: input.auditEvent ?? rule.auditEvent,
        userId: input.actor.user_id,
        correlationId: input.correlationId ?? undefined,
        result: 'allowed',
        payload: safeMetadata({
          from_status: current.status,
          to_status: input.to,
          actor_kind: input.actorKind,
          case_number: current.case_number,
        }),
      });
      if (rule.notificationEvent) {
        const recipient =
          input.actorKind === 'provider'
            ? current.owner_user_id
            : (input.assignedProviderUserId ??
              current.assigned_provider_user_id ??
              current.owner_user_id);
        await this.outbox.enqueue(manager, {
          eventType: rule.notificationEvent,
          caseId: input.caseId,
          recipientUserId: recipient,
          dedupeKey: `${input.caseId}:${rule.auditEvent}:${current.version + 1}:${recipient}`,
          correlationId: input.correlationId ?? null,
          payload: safeMetadata({
            case_id: input.caseId,
            from_status: current.status,
            to_status: input.to,
          }),
        });
      }
      if (
        input.to === 'completed' &&
        this.completionHook &&
        !input.skipLegacyCompletionHook
      ) {
        await this.completionHook.onCaseCompleted({
          caseId: input.caseId,
          manager,
          actorUserId: input.actor.user_id,
          providerUserId:
            current.assigned_provider_user_id ??
            input.assignedProviderUserId ??
            null,
          finalAnswerPresent:
            input.proof?.finalAnswerPresent === true ||
            Boolean(input.finalAnswerMessageId),
          now,
        });
      }
      Object.assign(current, changes);
      return current;
    };

    if (input.manager) return run(input.manager);
    if (input.serviceContext) {
      return this.rls.withService('pharmacist-ops', run);
    }
    return this.dataSource.transaction(run);
  }
}
