import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';

import { AuditService } from '../../audit/services/audit.service';
import { EncryptionService } from '../../security/services/encryption.service';
import { RlsContextService } from '../../security/services/rls-context.service';
import { UserRole } from '../../auth/enums/user-role.enum';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { MESSAGE_WRITABLE_STATUSES } from '../constants';
import {
  CaseConversation,
  CaseMessage,
  CASE_SENDER_ROLES,
  type CaseMessageType,
  type CaseSenderRole,
} from '../entities/conversation.entity';
import {
  ServiceCase,
  CaseReferral,
  CaseTimelineEntry,
} from '../entities/service-case.entity';
import { ServicePolicy, SlaPolicy } from '../entities/service-catalog.entity';
import {
  CaseAccessPolicyService,
  type CaseAccessOperation,
} from './access-policy.service';
import { CaseOutboxService } from './outbox.service';
import { CaseWorkflowService } from './workflow.service';
import { deadlinesOnFollowUp, resumeFinalAnswerDeadline } from './sla.service';
import {
  isUniqueViolation,
  requiredObject,
  requiredPositiveInt,
  requiredString,
  safeMetadata,
  scopedKey,
} from './helpers';

export interface AppendMessageInput {
  caseId: string;
  actor: AuthenticatedUser;
  content: string;
  messageType: CaseMessageType;
  dedupeKey?: string | null;
  manager?: EntityManager;
  serviceContext?: boolean;
  auditEvent?: string;
  timelineEvent?: string;
}

/**
 * Reusable asynchronous conversation engine. Messages are immutable,
 * encrypted, deterministically ordered, deduplicated and access-controlled.
 */
@Injectable()
export class CaseConversationService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly encryption: EncryptionService,
    private readonly access: CaseAccessPolicyService,
    private readonly workflow: CaseWorkflowService,
    private readonly audit: AuditService,
    private readonly outbox: CaseOutboxService,
    private readonly rls: RlsContextService,
  ) {}

  private serverSenderRole(actor: AuthenticatedUser): CaseSenderRole {
    const role: CaseSenderRole =
      actor.role === UserRole.PHARMACIST
        ? 'pharmacist'
        : actor.role === UserRole.ADMIN || actor.role === UserRole.SUPER_ADMIN
          ? 'admin'
          : 'patient';
    if (!CASE_SENDER_ROLES.includes(role)) {
      throw new ForbiddenException('SENDER_ROLE_NOT_ALLOWED');
    }
    return role;
  }

  private async authorize(
    manager: EntityManager,
    caseId: string,
    actor: AuthenticatedUser,
    operation: CaseAccessOperation,
    lock = false,
  ): Promise<ServiceCase> {
    const repo = manager.getRepository(ServiceCase);
    const serviceCase = await repo.findOne({
      where: { case_id: caseId },
      lock: lock ? { mode: 'pessimistic_write' } : undefined,
    });
    if (!serviceCase) throw new NotFoundException('CASE_NOT_FOUND');
    const decision = this.access.decide(actor, serviceCase, operation);
    if (!decision.allowed) throw new ForbiddenException(decision.reason);
    await this.access.requireClinicalAccess(
      manager,
      actor,
      serviceCase,
      'messages',
    );
    return serviceCase;
  }

  async createConversation(
    manager: EntityManager,
    caseId: string,
  ): Promise<CaseConversation> {
    const repo = manager.getRepository(CaseConversation);
    const row = repo.create({
      case_id: caseId,
      status: 'open',
      last_message_seq: 0,
      version: 0,
    });
    return repo.save(row);
  }

  async listMessages(
    caseId: string,
    actor: AuthenticatedUser,
    page: number,
    limit: number,
  ): Promise<{ items: Array<Record<string, unknown>>; total: number }> {
    return this.rls.withService('pharmacist-ops', async (manager) => {
      // The service context does not replace authorization: it only lets the
      // worker-style read see rows; AccessPolicy still decides per actor.
      const serviceCase = await this.authorize(
        manager,
        caseId,
        actor,
        actor.role === UserRole.PHARMACIST ? 'provider_read' : 'read',
      );
      void serviceCase;
      const repo = manager.getRepository(CaseMessage);
      const all = (await repo.find({ where: { case_id: caseId } }))
        .filter((row) => row.deleted_at === null)
        .sort((a, b) => a.conversation_seq - b.conversation_seq);
      const start = (Math.max(1, page) - 1) * limit;
      const items = all.slice(start, start + limit).map((row) => ({
        message_id: row.message_id,
        case_id: row.case_id,
        conversation_id: row.conversation_id,
        conversation_seq: row.conversation_seq,
        sender_user_id: row.sender_user_id,
        sender_role: row.sender_role,
        message_type: row.message_type,
        content: this.encryption.decrypt(row.content_encrypted),
        read_at: row.read_at?.toISOString() ?? null,
        created_at: row.created_at?.toISOString() ?? new Date(0).toISOString(),
      }));
      return { items, total: all.length };
    });
  }

  /** Internal append; all public write paths call it inside a transaction. */
  async appendMessage(input: AppendMessageInput): Promise<CaseMessage> {
    const run = async (manager: EntityManager): Promise<CaseMessage> => {
      if (!input.serviceContext) {
        await this.rls.applyActor(manager, input.actor.user_id);
      }
      const serviceCase = await this.authorize(
        manager,
        input.caseId,
        input.actor,
        'message',
        true,
      );
      if (!MESSAGE_WRITABLE_STATUSES.includes(serviceCase.status)) {
        throw new ConflictException('CASE_NOT_OPEN_FOR_MESSAGES');
      }
      if (!serviceCase.conversation_id) {
        throw new ConflictException('CONVERSATION_NOT_INITIALIZED');
      }
      const conversations = manager.getRepository(CaseConversation);
      const conversation = await conversations.findOne({
        where: { conversation_id: serviceCase.conversation_id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!conversation) throw new NotFoundException('CONVERSATION_NOT_FOUND');
      const dedupeKey = input.dedupeKey
        ? scopedKey([
            input.caseId,
            input.actor.user_id,
            input.messageType,
            input.dedupeKey,
          ])
        : null;
      if (dedupeKey) {
        const existing = await manager.getRepository(CaseMessage).findOne({
          where: {
            conversation_id: conversation.conversation_id,
            dedupe_key: dedupeKey,
          },
        });
        if (existing) return existing;
      }
      const content = input.content.trim();
      if (!content || content.length > 8000) {
        throw new BadRequestException('INVALID_MESSAGE_CONTENT');
      }
      const messages = manager.getRepository(CaseMessage);
      const row = messages.create({
        conversation_id: conversation.conversation_id,
        case_id: input.caseId,
        sender_user_id: input.actor.user_id,
        sender_role: this.serverSenderRole(input.actor),
        message_type: input.messageType,
        content_encrypted: this.encryption.encrypt(content),
        conversation_seq: conversation.last_message_seq + 1,
        dedupe_key: dedupeKey,
        read_at: null,
        edited_at: null,
        deleted_at: null,
      });
      let saved: CaseMessage;
      try {
        saved = await messages.save(row);
      } catch (error) {
        if (!isUniqueViolation(error)) throw error;
        const winner = dedupeKey
          ? await messages.findOne({
              where: {
                conversation_id: conversation.conversation_id,
                dedupe_key: dedupeKey,
              },
            })
          : null;
        if (!winner)
          throw new ConflictException('MESSAGE_DEDUPLICATION_CONFLICT');
        return winner;
      }
      await conversations.update(
        { conversation_id: conversation.conversation_id },
        {
          last_message_seq: conversation.last_message_seq + 1,
          version: conversation.version + 1,
        },
      );
      // Consolidated owner document sections 3-4: server-time response cycles,
      // chat start from the provider and the 24h / 1h warning timeline. A
      // patient's consecutive messages do NOT restart an open 15-minute cycle.
      const [lifecyclePolicy] = await manager.query<
        Array<{ response_due_minutes: string; chat_duration_hours: string }>
      >(
        `SELECT config->>'response_due_minutes' AS response_due_minutes,
                config->>'chat_duration_hours' AS chat_duration_hours
           FROM consultation_lifecycle.lifecycle_policies
          WHERE key='lifecycle' AND version=1 AND active=true LIMIT 1`,
      );
      const responseMinutes = Number(
        lifecyclePolicy?.response_due_minutes ?? 15,
      );
      const chatHours = Number(lifecyclePolicy?.chat_duration_hours ?? 24);
      if (saved.sender_role === 'patient') {
        await manager.query(
          `UPDATE service_case.service_cases
              SET last_patient_message_at=now(),
                  response_cycle_started_at=CASE
                    WHEN response_cycle_started_at IS NULL
                      OR (last_provider_response_at IS NOT NULL
                          AND last_provider_response_at >= response_cycle_started_at)
                    THEN now() ELSE response_cycle_started_at END,
                  response_cycle_due_at=CASE
                    WHEN response_cycle_started_at IS NULL
                      OR (last_provider_response_at IS NOT NULL
                          AND last_provider_response_at >= response_cycle_started_at)
                    THEN now() + ($1::int * interval '1 minute')
                    ELSE response_cycle_due_at END
            WHERE case_id=$2::uuid`,
          [responseMinutes, input.caseId],
        );
      } else if (
        saved.sender_role === 'pharmacist' ||
        saved.sender_role === 'admin'
      ) {
        await manager.query(
          `UPDATE service_case.service_cases
              SET last_provider_response_at=now(),
                  response_cycle_due_at=NULL,
                  chat_started_at=coalesce(chat_started_at, now()),
                  chat_expires_at=coalesce(
                    chat_expires_at, now() + ($1::int * interval '1 hour'))
            WHERE case_id=$2::uuid`,
          [chatHours, input.caseId],
        );
      }
      await manager.getRepository(CaseTimelineEntry).save(
        manager.getRepository(CaseTimelineEntry).create({
          case_id: input.caseId,
          event_type: input.timelineEvent ?? 'message.sent',
          actor_user_id: input.actor.user_id,
          from_status: null,
          to_status: null,
          metadata: safeMetadata({
            message_id: saved.message_id,
            message_type: saved.message_type,
          }),
        }),
      );
      await this.audit.log({
        entityManager: manager,
        entityType: 'service_case_message',
        entityId: saved.message_id,
        action: input.auditEvent ?? 'message.sent',
        userId: input.actor.user_id,
        payload: safeMetadata({
          case_id: input.caseId,
          message_type: saved.message_type,
          sender_role: saved.sender_role,
        }),
      });
      return saved;
    };
    if (input.manager) return run(input.manager);
    if (input.serviceContext)
      return this.rls.withService('pharmacist-ops', run);
    return this.dataSource.transaction(run);
  }

  async sendText(
    caseId: string,
    actor: AuthenticatedUser,
    content: string,
    idempotencyKey?: string,
  ): Promise<CaseMessage> {
    return this.dataSource.transaction(async (manager) => {
      await this.rls.applyActor(manager, actor.user_id);
      const serviceCase = await this.authorize(
        manager,
        caseId,
        actor,
        'message',
        true,
      );
      const saved = await this.appendMessage({
        manager,
        caseId,
        actor,
        content,
        messageType: 'text',
        dedupeKey: idempotencyKey ?? null,
      });
      if (
        actor.role === UserRole.PHARMACIST &&
        serviceCase.status === 'accepted' &&
        serviceCase.first_response_at === null
      ) {
        await this.workflow.transition({
          manager,
          caseId,
          to: 'in_consultation',
          actor,
          actorKind: 'provider',
          firstResponseAt: new Date(),
        });
      }
      return saved;
    });
  }

  async requestAdditionalInformation(
    caseId: string,
    actor: AuthenticatedUser,
    content: string,
  ): Promise<CaseMessage> {
    return this.dataSource.transaction(async (manager) => {
      await this.rls.applyActor(manager, actor.user_id);
      const serviceCase = await this.authorize(
        manager,
        caseId,
        actor,
        'provider_write',
        true,
      );
      if (!['accepted', 'in_consultation'].includes(serviceCase.status)) {
        throw new ConflictException('FOLLOW_UP_NOT_ALLOWED_IN_CURRENT_STATUS');
      }
      const policy = await this.followUpPolicy(manager);
      const maxFollowUps = requiredPositiveInt(policy.config, 'max_followups');
      if (serviceCase.follow_up_count >= maxFollowUps) {
        throw new ConflictException('FOLLOW_UP_LIMIT_REACHED');
      }
      const slaPolicy = await this.slaPolicyForCase(manager, serviceCase);
      const now = new Date();
      const deadlines = deadlinesOnFollowUp(
        slaPolicy,
        serviceCase.final_answer_due_at ?? null,
        now,
      );
      const saved = await this.appendMessage({
        manager,
        caseId,
        actor,
        content,
        messageType: 'additional_information_request',
        auditEvent: 'additional_information.requested',
        timelineEvent: 'additional_information.requested',
      });
      await this.workflow.transition({
        manager,
        caseId,
        to: 'awaiting_patient',
        actor,
        actorKind: 'provider',
        followUpCount: serviceCase.follow_up_count + 1,
        patientReplyDueAt: deadlines.patient_reply_due_at,
        finalAnswerDueAt: deadlines.final_answer_due_at,
        slaWarningAt: deadlines.sla_warning_at,
      });
      await this.outbox.enqueue(manager, {
        eventType: 'additional_information.requested',
        caseId,
        recipientUserId: serviceCase.owner_user_id,
        dedupeKey: `${caseId}:follow-up:${serviceCase.follow_up_count + 1}`,
        payload: safeMetadata({ case_id: caseId }),
      });
      return saved;
    });
  }

  async patientReply(
    caseId: string,
    actor: AuthenticatedUser,
    content: string,
    idempotencyKey?: string,
  ): Promise<CaseMessage> {
    return this.dataSource.transaction(async (manager) => {
      await this.rls.applyActor(manager, actor.user_id);
      const serviceCase = await this.authorize(
        manager,
        caseId,
        actor,
        'message',
        true,
      );
      if (serviceCase.status !== 'awaiting_patient') {
        throw new ConflictException('NO_PENDING_INFORMATION_REQUEST');
      }
      const saved = await this.appendMessage({
        manager,
        caseId,
        actor,
        content,
        messageType: 'patient_reply',
        dedupeKey: idempotencyKey ?? null,
        auditEvent: 'patient.replied',
        timelineEvent: 'patient.replied',
      });
      const slaPolicy = await this.slaPolicyForCase(manager, serviceCase);
      const requestedAt =
        serviceCase.patient_reply_due_at ??
        new Date(Date.now() - slaPolicy.patient_reply_due_minutes * 60_000);
      const resumed = resumeFinalAnswerDeadline(
        serviceCase.final_answer_due_at ?? null,
        requestedAt,
        new Date(),
      );
      await this.workflow.transition({
        manager,
        caseId,
        to: 'in_consultation',
        actor,
        actorKind: 'patient',
        finalAnswerDueAt: resumed,
        patientReplyDueAt: null,
        slaWarningAt: resumed
          ? new Date(
              resumed.getTime() -
                Math.min(
                  slaPolicy.warning_minutes,
                  slaPolicy.final_answer_due_minutes,
                ) *
                  60_000,
            )
          : null,
      });
      return saved;
    });
  }

  async submitFinalAnswer(
    caseId: string,
    actor: AuthenticatedUser,
    content: string,
    idempotencyKey?: string,
  ): Promise<CaseMessage> {
    return this.dataSource.transaction(async (manager) => {
      await this.rls.applyActor(manager, actor.user_id);
      const serviceCase = await this.authorize(
        manager,
        caseId,
        actor,
        'provider_write',
        true,
      );
      if (!['accepted', 'in_consultation'].includes(serviceCase.status)) {
        throw new ConflictException(
          'FINAL_ANSWER_NOT_ALLOWED_IN_CURRENT_STATUS',
        );
      }
      const saved = await this.appendMessage({
        manager,
        caseId,
        actor,
        content,
        messageType: 'final_answer',
        dedupeKey: idempotencyKey ?? null,
        auditEvent: 'final_answer.submitted',
        timelineEvent: 'final_answer.submitted',
      });
      await this.workflow.transition({
        manager,
        caseId,
        to: 'answered',
        actor,
        actorKind: 'provider',
        proof: { finalAnswerPresent: true },
        finalAnswerMessageId: saved.message_id,
        resolvedAt: new Date(),
      });
      return saved;
    });
  }

  async complete(
    caseId: string,
    actor: AuthenticatedUser,
  ): Promise<ServiceCase> {
    return this.dataSource.transaction(async (manager) => {
      await this.rls.applyActor(manager, actor.user_id);
      const serviceCase = await this.authorize(
        manager,
        caseId,
        actor,
        'read',
        true,
      );
      if (
        serviceCase.status !== 'answered' &&
        serviceCase.status !== 'referred'
      ) {
        throw new ConflictException('CASE_NOT_READY_FOR_COMPLETION');
      }
      if (!serviceCase.final_answer_message_id && !serviceCase.referral_id) {
        throw new ConflictException('FINAL_ANSWER_OR_REFERRAL_REQUIRED');
      }
      const updated = await this.workflow.transition({
        manager,
        caseId,
        to: 'completed',
        actor,
        actorKind: 'patient',
        proof: {
          finalAnswerPresent: Boolean(serviceCase.final_answer_message_id),
          referralRecorded: Boolean(serviceCase.referral_id),
        },
      });
      if (serviceCase.conversation_id) {
        await manager
          .getRepository(CaseConversation)
          .update(
            { conversation_id: serviceCase.conversation_id },
            { status: 'closed' },
          );
      }
      return updated;
    });
  }

  async refer(
    caseId: string,
    actor: AuthenticatedUser,
    targetDomain: string,
    reason: string,
  ): Promise<CaseReferral> {
    return this.dataSource.transaction(async (manager) => {
      await this.rls.applyActor(manager, actor.user_id);
      const serviceCase = await this.authorize(
        manager,
        caseId,
        actor,
        'provider_write',
        true,
      );
      if (!['accepted', 'in_consultation'].includes(serviceCase.status)) {
        throw new ConflictException('REFERRAL_NOT_ALLOWED_IN_CURRENT_STATUS');
      }
      const policy = await this.safetyPolicy(manager);
      const domains = policy.config.allowed_referral_domains;
      if (
        !Array.isArray(domains) ||
        !domains.includes(targetDomain) ||
        !reason.trim()
      ) {
        throw new BadRequestException('REFERRAL_POLICY_VIOLATION');
      }
      const policyVersion = requiredString(policy.config, 'policy_version');
      const referrals = manager.getRepository(CaseReferral);
      const referral = await referrals.save(
        referrals.create({
          case_id: caseId,
          actor_user_id: actor.user_id,
          target_domain: targetDomain,
          reason: reason.trim(),
          permitted_data: safeMetadata({
            case_id: caseId,
            reason_code: 'provided',
          }),
          policy_version: policyVersion,
        }),
      );
      await this.appendMessage({
        manager,
        caseId,
        actor,
        content: reason,
        messageType: 'referral',
        auditEvent: 'case.referred',
        timelineEvent: 'case.referred',
      });
      await this.workflow.transition({
        manager,
        caseId,
        to: 'referred',
        actor,
        actorKind: 'provider',
        proof: { referralRecorded: true },
        referralId: referral.referral_id,
      });
      return referral;
    });
  }

  private async followUpPolicy(manager: EntityManager): Promise<ServicePolicy> {
    const row = await manager.getRepository(ServicePolicy).findOne({
      where: {
        domain: 'pharmacist_services',
        key: 'follow_up',
        active: true,
      },
    });
    if (!row) {
      throw new ConflictException('FOLLOW_UP_POLICY_NOT_CONFIGURED');
    }
    return row;
  }

  private async safetyPolicy(manager: EntityManager): Promise<ServicePolicy> {
    const row = await manager.getRepository(ServicePolicy).findOne({
      where: { domain: 'pharmacist_services', key: 'safety', active: true },
    });
    if (!row) throw new ConflictException('SAFETY_POLICY_NOT_CONFIGURED');
    void requiredObject(row.config, 'notice_templates');
    return row;
  }

  private async slaPolicyForCase(
    manager: EntityManager,
    serviceCase: ServiceCase,
  ): Promise<SlaPolicy> {
    if (!serviceCase.sla_policy_id) {
      throw new ConflictException('SLA_POLICY_MISSING');
    }
    const row = await manager.getRepository(SlaPolicy).findOne({
      where: { sla_policy_id: serviceCase.sla_policy_id },
    });
    if (!row) throw new ConflictException('SLA_POLICY_MISSING');
    return row;
  }
}
