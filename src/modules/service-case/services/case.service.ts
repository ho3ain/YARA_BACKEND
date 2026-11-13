import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { randomUUID } from 'crypto';
import { DataSource, EntityManager } from 'typeorm';

import { AuditService } from '../../audit/services/audit.service';
import { EncryptionService } from '../../security/services/encryption.service';
import { RlsContextService } from '../../security/services/rls-context.service';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import {
  CaseAnswer,
  CaseConsent,
  CaseFeedback,
  CaseTimelineEntry,
  ServiceCase,
} from '../entities/service-case.entity';
import { CaseRefund } from '../entities/financial.entity';
import { CaseConsentEvent } from '../entities/hardening.entity';
import {
  CaseFormSchema,
  ServiceIntent,
  ServicePolicy,
  ServiceTopic,
  ServiceTypeConfig,
  SlaPolicy,
} from '../entities/service-catalog.entity';
import { CaseAccessPolicyService } from './access-policy.service';
import { CaseConversationService } from './conversation.service';
import { CaseWorkflowService } from './workflow.service';
import { PolicyRegistryService } from './policy-registry.service';
import { OperationalMetricsService } from './operational-metrics.service';
import { ServiceCatalogService } from './pricing.service';
import {
  CapabilityGuardService,
  HealthRecordBoundaryService,
} from './capability-guard.service';
import { ApprovalGuardService } from './approval-guard.service';
import { ConsentBoundaryService } from './consent-boundary.service';
import { StructuredLogService } from './structured-log.service';
import { deadlinesOnSubmit } from './sla.service';
import {
  PHARMACIST_DOMAIN,
  isUniqueViolation,
  newCaseNumber,
  requiredObject,
  requiredPositiveInt,
  requiredString,
  safeMetadata,
  scopedKey,
} from './helpers';
import type {
  CancelCaseDto,
  CreateCaseDto,
  FeedbackDto,
  GrantConsentDto,
  UpdateCaseDto,
} from '../dto/case.dto';

/** Standard envelope-compatible safety refusal with an approved notice. */
export class SafetyPolicyException extends ConflictException {
  readonly code: string;
  readonly notice: string;

  constructor(code: string, notice: string) {
    super({ error_code: code, message: code, details: { notice } });
    this.code = code;
    this.notice = notice;
    this.message = code;
  }
}

function serializeAnswer(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean')
    return String(value);
  return JSON.stringify(value) ?? '';
}

interface FormSpec {
  schema: CaseFormSchema;
  fields: Array<{
    key: string;
    required: boolean;
    maxLength?: number;
  }>;
}

export interface CatalogView {
  service_type: Record<string, unknown>;
  topics: Array<Record<string, unknown>>;
  intents: Array<Record<string, unknown>>;
  pricing: Record<string, unknown>;
  sla: Record<string, unknown>;
  safety: Record<string, unknown>;
}

/**
 * Patient-facing draft/submission lifecycle of the SHARED Case Core.
 * Domain-specific rules (pharmacist eligibility, assignment, etc.) live in
 * the pharmacist module; this service has no provider dependency.
 */
@Injectable()
export class ServiceCaseService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly encryption: EncryptionService,
    private readonly access: CaseAccessPolicyService,
    private readonly workflow: CaseWorkflowService,
    private readonly conversations: CaseConversationService,
    private readonly catalog: ServiceCatalogService,
    private readonly audit: AuditService,
    private readonly rls: RlsContextService,
    private readonly policies: PolicyRegistryService,
    private readonly metrics: OperationalMetricsService,
    private readonly capabilities: CapabilityGuardService,
    private readonly healthRecords: HealthRecordBoundaryService,
    private readonly approval: ApprovalGuardService,
    private readonly consentBoundary: ConsentBoundaryService,
    private readonly logs: StructuredLogService,
  ) {}

  private assertOwner(
    actor: AuthenticatedUser,
    serviceCase: ServiceCase,
    operation: Parameters<CaseAccessPolicyService['decide']>[2],
  ): void {
    const decision = this.access.decide(actor, serviceCase, operation);
    if (!decision.allowed) throw new ForbiddenException(decision.reason);
  }

  private async serviceContextRead<T>(
    work: (manager: EntityManager) => Promise<T>,
  ): Promise<T> {
    return this.rls.withService('pharmacist-ops', work);
  }

  async publicCatalog(): Promise<CatalogView> {
    return this.serviceContextRead(async (manager) => {
      const type = await this.catalog.activeServiceType(manager);
      const pricing = await this.catalog.activePricing(
        manager,
        type.service_type_id,
      );
      const sla = await this.catalog.activeSla(manager, type.service_type_id);
      const safety = await this.catalog.safetyPolicy(manager);
      const topics = await manager.getRepository(ServiceTopic).find({
        where: { domain: PHARMACIST_DOMAIN, active: true },
        order: { sort_order: 'ASC' },
      });
      const intents = await manager.getRepository(ServiceIntent).find({
        where: { domain: PHARMACIST_DOMAIN, active: true },
        order: { sort_order: 'ASC' },
      });
      const notices = requiredObject(safety.config, 'notice_templates');
      return {
        service_type: {
          id: type.service_type_id,
          key: type.key,
          name_fa: type.name_fa,
          version: type.version,
        },
        topics: topics.map((row) => ({
          id: row.topic_id,
          key: row.key,
          name_fa: row.name_fa,
          parent_topic_id: row.parent_topic_id,
          group_key: row.group_key,
          sort_order: row.sort_order,
          form_schema_id: row.form_schema_id,
        })),
        intents: intents.map((row) => ({
          id: row.intent_id,
          key: row.key,
          name_fa: row.name_fa,
          group_key: row.group_key,
          sort_order: row.sort_order,
          form_schema_id: row.form_schema_id,
        })),
        pricing: {
          amount_minor: Number(pricing.amount_minor),
          currency: pricing.currency,
          commission_bps: pricing.commission_bps,
          version: pricing.version,
        },
        sla: {
          priority: sla.priority,
          version: sla.version,
          acceptance_due_minutes: sla.acceptance_due_minutes,
          first_response_due_minutes: sla.first_response_due_minutes,
          final_answer_due_minutes: sla.final_answer_due_minutes,
          patient_reply_due_minutes: sla.patient_reply_due_minutes,
        },
        safety: {
          policy_version: requiredString(safety.config, 'policy_version'),
          scope_notice_fa: requiredString(notices, 'scope_notice_fa'),
          emergency_notice_fa: requiredString(notices, 'emergency_notice_fa'),
          consultation_notice_fa: requiredString(
            notices,
            'consultation_notice_fa',
          ),
        },
      };
    });
  }

  private async catalogRows(
    manager: EntityManager,
    serviceTypeKey: string,
    topicId?: string | null,
    intentId?: string | null,
  ): Promise<{
    type: ServiceTypeConfig;
    topic: ServiceTopic | null;
    intent: ServiceIntent | null;
  }> {
    const type = await this.catalog.activeServiceType(manager, serviceTypeKey);
    this.approval.assertProductApproved(
      type,
      'SERVICE_TYPE_NOT_PRODUCT_APPROVED',
    );
    if (type.domain !== PHARMACIST_DOMAIN) {
      // Shared core supports other domains; this Sprint 1 controller does not.
      throw new BadRequestException('SERVICE_DOMAIN_NOT_SUPPORTED');
    }
    let topic: ServiceTopic | null = null;
    let intent: ServiceIntent | null = null;
    if (topicId) {
      topic = await manager.getRepository(ServiceTopic).findOne({
        where: { topic_id: topicId, domain: PHARMACIST_DOMAIN, active: true },
      });
      if (!topic) throw new BadRequestException('TOPIC_NOT_ACTIVE');
    }
    if (intentId) {
      intent = await manager.getRepository(ServiceIntent).findOne({
        where: { intent_id: intentId, domain: PHARMACIST_DOMAIN, active: true },
      });
      if (!intent) throw new BadRequestException('INTENT_NOT_ACTIVE');
    }
    return { type, topic, intent };
  }

  private async formSpecs(
    manager: EntityManager,
    type: ServiceTypeConfig,
    topic: ServiceTopic | null,
    intent: ServiceIntent | null,
  ): Promise<FormSpec[]> {
    const ids = [
      type.form_schema_id,
      topic?.form_schema_id ?? null,
      intent?.form_schema_id ?? null,
    ].filter((id): id is string => typeof id === 'string');
    const repo = manager.getRepository(CaseFormSchema);
    const specs: FormSpec[] = [];
    for (const id of [...new Set(ids)]) {
      const schema = await repo.findOne({
        where: { form_schema_id: id, active: true },
      });
      if (!schema) throw new ConflictException('FORM_SCHEMA_NOT_ACTIVE');
      const fields = schema.schema.fields;
      if (!Array.isArray(fields)) {
        throw new ConflictException('FORM_SCHEMA_INVALID');
      }
      specs.push({
        schema,
        fields: fields.map((field) => {
          const record = field as Record<string, unknown>;
          return {
            key: String(record.key),
            required: record.required === true,
            maxLength:
              typeof record.max_length === 'number'
                ? record.max_length
                : undefined,
          };
        }),
      });
    }
    return specs;
  }

  private validateAnswers(
    specs: FormSpec[],
    answers: Record<string, unknown>,
  ): void {
    for (const spec of specs) {
      for (const field of spec.fields) {
        const key = `${spec.schema.key}:${field.key}`;
        const value = answers[key];
        if (
          field.required &&
          (value === undefined || value === null || value === '')
        ) {
          throw new BadRequestException(`MISSING_REQUIRED_ANSWER: ${key}`);
        }
        if (
          value !== undefined &&
          typeof value !== 'string' &&
          typeof value !== 'number' &&
          typeof value !== 'boolean'
        ) {
          throw new BadRequestException(`INVALID_ANSWER: ${key}`);
        }
        if (
          typeof value === 'string' &&
          value.length > (field.maxLength ?? 1000)
        ) {
          throw new BadRequestException(`ANSWER_TOO_LONG: ${key}`);
        }
      }
    }
  }

  private async syncAnswers(
    manager: EntityManager,
    caseId: string,
    specs: FormSpec[],
    answers: Record<string, unknown>,
    actor: AuthenticatedUser,
  ): Promise<void> {
    const repo = manager.getRepository(CaseAnswer);
    const existing = await repo.find({ where: { case_id: caseId } });
    for (const spec of specs) {
      for (const field of spec.fields) {
        const key = `${spec.schema.key}:${field.key}`;
        const value = answers[key];
        if (value === undefined) continue;
        const row = existing.find((item) => item.field_key === key);
        const encrypted = this.encryption.encrypt(serializeAnswer(value));
        if (row) {
          row.value_encrypted = encrypted;
          row.schema_version = spec.schema.version;
          await repo.save(row);
        } else {
          await repo.save(
            repo.create({
              case_id: caseId,
              field_key: key,
              value_encrypted: encrypted,
              schema_version: spec.schema.version,
            }),
          );
        }
      }
    }
    if (Object.keys(answers).length) {
      await this.audit.log({
        entityManager: manager,
        entityType: 'service_case',
        entityId: caseId,
        action: 'case.answers_updated',
        userId: actor.user_id,
        payload: safeMetadata({
          case_id: caseId,
          answer_count: Object.keys(answers).length,
        }),
      });
    }
  }

  private buildCatalogSnapshot(input: {
    type: ServiceTypeConfig;
    topic: ServiceTopic | null;
    intent: ServiceIntent | null;
    specs: FormSpec[];
    safety: ServicePolicy;
  }): Record<string, unknown> {
    return {
      service_type: {
        id: input.type.service_type_id,
        key: input.type.key,
        version: input.type.version,
      },
      topic: input.topic
        ? {
            id: input.topic.topic_id,
            key: input.topic.key,
            version: input.topic.version,
            out_of_scope: input.topic.out_of_scope,
          }
        : null,
      intent: input.intent
        ? {
            id: input.intent.intent_id,
            key: input.intent.key,
            version: input.intent.version,
            requires_review: input.intent.requires_review,
          }
        : null,
      forms: input.specs.map((spec) => ({
        id: spec.schema.form_schema_id,
        key: spec.schema.key,
        version: spec.schema.version,
      })),
      safety_policy_version: requiredString(
        input.safety.config,
        'policy_version',
      ),
    };
  }

  async createDraft(
    actor: AuthenticatedUser,
    dto: CreateCaseDto,
    idempotencyKey?: string,
    correlationId?: string,
  ): Promise<ServiceCase> {
    return this.dataSource.transaction(async (manager) => {
      await this.rls.applyActor(manager, actor.user_id);
      await this.capabilities.assertServiceTypeSupported(
        dto.serviceTypeKey ?? 'text_consultation',
        actor,
        { correlationId: correlationId ?? null, source: 'case.create' },
        manager,
      );
      const cases = manager.getRepository(ServiceCase);
      const dedupeKey = idempotencyKey
        ? scopedKey(['create', actor.user_id, idempotencyKey])
        : null;
      if (dedupeKey) {
        const existing = await cases.findOne({
          where: { owner_user_id: actor.user_id, create_dedupe_key: dedupeKey },
        });
        if (existing) {
          this.assertOwner(actor, existing, 'read');
          return existing;
        }
      }
      const { type, topic, intent } = await this.catalogRows(
        manager,
        dto.serviceTypeKey ?? 'text_consultation',
        dto.topicId ?? null,
        dto.intentId ?? null,
      );
      const pricing = await this.catalog.activePricing(
        manager,
        type.service_type_id,
      );
      const sla = await this.catalog.activeSla(
        manager,
        type.service_type_id,
        dto.priority ?? 'standard',
      );
      const safety = await this.catalog.safetyPolicy(manager);
      const policySnapshot = await this.policies.snapshot(manager);
      const specs = await this.formSpecs(manager, type, topic, intent);
      const answers = dto.answers ?? {};
      this.validateAnswers(specs, answers);
      const now = new Date();
      const caseId = randomUUID();
      const row = cases.create({
        case_id: caseId,
        case_number: newCaseNumber(now),
        domain: PHARMACIST_DOMAIN,
        service_type_id: type.service_type_id,
        service_type_key: type.key,
        service_type_version: type.version,
        owner_user_id: actor.user_id,
        patient_user_id: actor.user_id,
        topic_id: topic?.topic_id ?? null,
        intent_id: intent?.intent_id ?? null,
        catalog_snapshot: this.buildCatalogSnapshot({
          type,
          topic,
          intent,
          specs,
          safety,
        }),
        question_encrypted: this.encryption.encrypt(dto.question.trim()),
        form_schema_id: specs[0]?.schema.form_schema_id ?? null,
        form_schema_version: specs[0]?.schema.version ?? null,
        priority: dto.priority ?? 'standard',
        status: 'draft',
        assigned_provider_user_id: null,
        conversation_id: null,
        price_snapshot: this.catalog.buildSnapshot(pricing, now),
        policy_snapshot: policySnapshot as unknown as Record<string, unknown>,
        policy_snapshot_version: policySnapshot.version,
        payment_id: null,
        sla_policy_id: sla.sla_policy_id,
        version: 0,
        create_dedupe_key: dedupeKey,
        created_at: now,
        updated_at: now,
      });
      let saved: ServiceCase;
      try {
        saved = await cases.save(row);
      } catch (error) {
        if (isUniqueViolation(error) && dedupeKey) {
          const winner = await cases.findOne({
            where: {
              owner_user_id: actor.user_id,
              create_dedupe_key: dedupeKey,
            },
          });
          if (winner) return winner;
        }
        throw error;
      }
      const conversation = await this.conversations.createConversation(
        manager,
        saved.case_id,
      );
      await cases.update(
        { case_id: saved.case_id },
        { conversation_id: conversation.conversation_id },
      );
      saved.conversation_id = conversation.conversation_id;
      await this.syncAnswers(manager, saved.case_id, specs, answers, actor);
      await manager.getRepository(CaseTimelineEntry).save(
        manager.getRepository(CaseTimelineEntry).create({
          case_id: saved.case_id,
          event_type: 'case.created',
          actor_user_id: actor.user_id,
          from_status: null,
          to_status: 'draft',
          metadata: safeMetadata({ case_number: saved.case_number }),
        }),
      );
      await this.metrics.increment(manager, 'case.created');
      await this.audit.log({
        entityManager: manager,
        entityType: 'service_case',
        entityId: saved.case_id,
        action: 'case.created',
        userId: actor.user_id,
        correlationId,
        payload: safeMetadata({
          case_number: saved.case_number,
          service_type_key: type.key,
          topic_selected: Boolean(topic),
          intent_selected: Boolean(intent),
        }),
      });
      return saved;
    });
  }

  async updateDraft(
    caseId: string,
    actor: AuthenticatedUser,
    dto: UpdateCaseDto,
  ): Promise<ServiceCase> {
    return this.dataSource.transaction(async (manager) => {
      await this.rls.applyActor(manager, actor.user_id);
      const cases = manager.getRepository(ServiceCase);
      const serviceCase = await cases.findOne({
        where: { case_id: caseId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!serviceCase) throw new NotFoundException('CASE_NOT_FOUND');
      this.assertOwner(actor, serviceCase, 'write_draft');
      const { type, topic, intent } = await this.catalogRows(
        manager,
        serviceCase.service_type_key,
        dto.topicId === undefined ? serviceCase.topic_id : dto.topicId,
        dto.intentId === undefined ? serviceCase.intent_id : dto.intentId,
      );
      const safety = await this.catalog.safetyPolicy(manager);
      const specs = await this.formSpecs(manager, type, topic, intent);
      const answers = dto.answers ?? {};
      this.validateAnswers(specs, answers);
      serviceCase.topic_id = topic?.topic_id ?? null;
      serviceCase.intent_id = intent?.intent_id ?? null;
      serviceCase.catalog_snapshot = this.buildCatalogSnapshot({
        type,
        topic,
        intent,
        specs,
        safety,
      });
      if (dto.question !== undefined) {
        serviceCase.question_encrypted = this.encryption.encrypt(
          dto.question.trim(),
        );
      }
      serviceCase.version += 1;
      await cases.save(serviceCase);
      await this.syncAnswers(manager, caseId, specs, answers, actor);
      await this.audit.log({
        entityManager: manager,
        entityType: 'service_case',
        entityId: caseId,
        action: 'case.draft_updated',
        userId: actor.user_id,
        payload: safeMetadata({
          case_id: caseId,
          version: serviceCase.version,
        }),
      });
      return serviceCase;
    });
  }

  async submit(
    caseId: string,
    actor: AuthenticatedUser,
  ): Promise<{
    caseId: string;
    status: string;
    price: Record<string, unknown>;
  }> {
    return this.dataSource.transaction(async (manager) => {
      await this.rls.applyActor(manager, actor.user_id);
      const cases = manager.getRepository(ServiceCase);
      const serviceCase = await cases.findOne({
        where: { case_id: caseId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!serviceCase) throw new NotFoundException('CASE_NOT_FOUND');
      this.assertOwner(actor, serviceCase, 'write_draft');
      const snapshot = serviceCase.catalog_snapshot ?? {};
      const topicSnapshot = snapshot.topic as
        { key?: string; out_of_scope?: boolean } | null | undefined;
      const intentSnapshot = snapshot.intent as
        { requires_review?: boolean } | null | undefined;
      const safety = await this.catalog.safetyPolicy(manager);
      const notices = requiredObject(safety.config, 'notice_templates');
      const emergencyTopics = safety.config.emergency_topic_keys;
      const isEmergency =
        Array.isArray(emergencyTopics) &&
        typeof topicSnapshot?.key === 'string' &&
        emergencyTopics.includes(topicSnapshot.key);
      if (isEmergency) {
        // Policy-configured flag ONLY. No keyword-based diagnosis, no claim of
        // an immediate pharmacist response, no ordinary queue entry.
        throw new SafetyPolicyException(
          'EMERGENCY_SAFETY_PATH_REQUIRED',
          requiredString(notices, 'emergency_notice_fa'),
        );
      }
      if (topicSnapshot?.out_of_scope || intentSnapshot?.requires_review) {
        throw new SafetyPolicyException(
          'PHARMACIST_SCOPE_REFERRAL_REQUIRED',
          requiredString(notices, 'scope_notice_fa'),
        );
      }
      if (!serviceCase.question_encrypted || !serviceCase.price_snapshot) {
        throw new ConflictException('CASE_INCOMPLETE');
      }
      const slaPolicy = await manager.getRepository(SlaPolicy).findOne({
        where: { sla_policy_id: serviceCase.sla_policy_id ?? undefined },
      });
      if (!slaPolicy) throw new ConflictException('SLA_POLICY_MISSING');
      const deadlines = deadlinesOnSubmit(slaPolicy, new Date());
      await this.metrics.increment(manager, 'case.submitted');
      await this.workflow.transition({
        manager,
        caseId,
        to: 'awaiting_payment',
        actor,
        actorKind: 'patient',
        proof: { pricingConfigured: true },
        submittedAt: new Date(),
        acceptanceDueAt: deadlines.acceptance_due_at,
        slaWarningAt: deadlines.sla_warning_at,
      });
      return {
        caseId,
        status: 'awaiting_payment',
        price: serviceCase.price_snapshot,
      };
    });
  }

  async list(
    actor: AuthenticatedUser,
    page: number,
    limit: number,
    status?: string,
  ): Promise<{ items: Array<Record<string, unknown>>; total: number }> {
    return this.serviceContextRead(async (manager) => {
      const repo = manager.getRepository(ServiceCase);
      // Object-level filter: never rely on a client-supplied patient scope.
      const rows = (
        await repo.find({ where: { owner_user_id: actor.user_id } })
      )
        .filter((row) => (status ? row.status === status : true))
        .sort(
          (a, b) =>
            (b.created_at?.getTime() ?? 0) - (a.created_at?.getTime() ?? 0),
        );
      return {
        items: rows
          .slice((page - 1) * limit, page * limit)
          .map((row) => this.summary(row)),
        total: rows.length,
      };
    });
  }

  private summary(row: ServiceCase): Record<string, unknown> {
    return {
      case_id: row.case_id,
      case_number: row.case_number,
      domain: row.domain,
      service_type_key: row.service_type_key,
      status: row.status,
      priority: row.priority,
      owner_user_id: row.owner_user_id,
      patient_user_id: row.patient_user_id,
      requester_type: row.requester_type,
      actual_patient_id: row.actual_patient_id,
      physical_country_code: row.physical_country_code,
      intake_session_id: row.intake_session_id,
      safety_disposition: row.safety_disposition,
      created_at: row.created_at?.toISOString() ?? null,
      submitted_at: row.submitted_at?.toISOString() ?? null,
      completed_at: row.completed_at?.toISOString() ?? null,
      assigned_provider_user_id: row.assigned_provider_user_id,
      price_snapshot: row.price_snapshot,
      sla_breached_at: row.sla_breached_at?.toISOString() ?? null,
    };
  }

  async detail(
    caseId: string,
    actor: AuthenticatedUser,
  ): Promise<Record<string, unknown>> {
    return this.serviceContextRead(async (manager) => {
      const repo = manager.getRepository(ServiceCase);
      const serviceCase = await repo.findOne({ where: { case_id: caseId } });
      if (!serviceCase) throw new NotFoundException('CASE_NOT_FOUND');
      await this.access.requireClinicalAccess(
        manager,
        actor,
        serviceCase,
        'question',
      );
      const answers = await manager
        .getRepository(CaseAnswer)
        .find({ where: { case_id: caseId } });
      return {
        ...this.summary(serviceCase),
        catalog_snapshot: serviceCase.catalog_snapshot,
        question: serviceCase.question_encrypted
          ? this.encryption.decrypt(serviceCase.question_encrypted)
          : null,
        answers: Object.fromEntries(
          answers.map((answer) => [
            answer.field_key,
            this.encryption.decrypt(answer.value_encrypted),
          ]),
        ),
        conversation_id: serviceCase.conversation_id,
      };
    });
  }

  async timeline(
    caseId: string,
    actor: AuthenticatedUser,
    page: number,
    limit: number,
  ): Promise<{ items: Array<Record<string, unknown>>; total: number }> {
    return this.serviceContextRead(async (manager) => {
      const serviceCase = await manager
        .getRepository(ServiceCase)
        .findOne({ where: { case_id: caseId } });
      if (!serviceCase) throw new NotFoundException('CASE_NOT_FOUND');
      this.assertOwner(actor, serviceCase, 'read');
      const rows = (
        await manager.getRepository(CaseTimelineEntry).find({
          where: { case_id: caseId },
        })
      ).sort(
        (a, b) =>
          (a.created_at?.getTime() ?? 0) - (b.created_at?.getTime() ?? 0),
      );
      return {
        items: rows.slice((page - 1) * limit, page * limit).map((row) => ({
          timeline_id: row.timeline_id,
          event_type: row.event_type,
          actor_user_id: row.actor_user_id,
          from_status: row.from_status,
          to_status: row.to_status,
          metadata: row.metadata,
          created_at: row.created_at?.toISOString() ?? null,
        })),
        total: rows.length,
      };
    });
  }

  async cancel(
    caseId: string,
    actor: AuthenticatedUser,
    dto: CancelCaseDto,
  ): Promise<ServiceCase> {
    return this.dataSource.transaction(async (manager) => {
      await this.rls.applyActor(manager, actor.user_id);
      const serviceCase = await manager.getRepository(ServiceCase).findOne({
        where: { case_id: caseId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!serviceCase) throw new NotFoundException('CASE_NOT_FOUND');
      this.assertOwner(actor, serviceCase, 'cancel');
      return this.workflow.transition({
        manager,
        caseId,
        to: 'cancelled',
        actor,
        actorKind: 'patient',
        proof: { unpaid: serviceCase.payment_id === null },
        reason: dto.reason ?? null,
      });
    });
  }

  async feedback(
    caseId: string,
    actor: AuthenticatedUser,
    dto: FeedbackDto,
  ): Promise<CaseFeedback> {
    return this.dataSource.transaction(async (manager) => {
      await this.rls.applyActor(manager, actor.user_id);
      const serviceCase = await manager
        .getRepository(ServiceCase)
        .findOne({ where: { case_id: caseId } });
      if (!serviceCase) throw new NotFoundException('CASE_NOT_FOUND');
      this.assertOwner(actor, serviceCase, 'feedback');
      const repo = manager.getRepository(CaseFeedback);
      const existing = await repo.findOne({
        where: { case_id: caseId, owner_user_id: actor.user_id },
      });
      if (existing) return existing;
      const row = await repo.save(
        repo.create({
          case_id: caseId,
          owner_user_id: actor.user_id,
          rating: dto.rating,
          comment_encrypted: dto.comment
            ? this.encryption.encrypt(dto.comment.trim())
            : null,
        }),
      );
      await this.audit.log({
        entityManager: manager,
        entityType: 'service_case_feedback',
        entityId: row.feedback_id,
        action: 'feedback.submitted',
        userId: actor.user_id,
        payload: safeMetadata({ case_id: caseId, rating: dto.rating }),
      });
      return row;
    });
  }

  async assignmentStatus(
    caseId: string,
    actor: AuthenticatedUser,
  ): Promise<Record<string, unknown>> {
    return this.serviceContextRead(async (manager) => {
      const serviceCase = await manager
        .getRepository(ServiceCase)
        .findOne({ where: { case_id: caseId } });
      if (!serviceCase) throw new NotFoundException('CASE_NOT_FOUND');
      this.assertOwner(actor, serviceCase, 'read');
      return {
        case_id: serviceCase.case_id,
        status: serviceCase.status,
        assigned_provider_user_id: serviceCase.assigned_provider_user_id,
        acceptance_due_at: serviceCase.acceptance_due_at?.toISOString() ?? null,
        accepted_at: serviceCase.accepted_at?.toISOString() ?? null,
        sla_breached_at: serviceCase.sla_breached_at?.toISOString() ?? null,
      };
    });
  }

  async refundStatus(
    caseId: string,
    actor: AuthenticatedUser,
    page: number,
    limit: number,
  ): Promise<{ items: Array<Record<string, unknown>>; total: number }> {
    return this.serviceContextRead(async (manager) => {
      const serviceCase = await manager
        .getRepository(ServiceCase)
        .findOne({ where: { case_id: caseId } });
      if (!serviceCase) throw new NotFoundException('CASE_NOT_FOUND');
      this.assertOwner(actor, serviceCase, 'read');
      const rows = await manager.getRepository(CaseRefund).find({
        where: { case_id: caseId },
      });
      return {
        items: rows.slice((page - 1) * limit, page * limit).map((row) => ({
          refund_id: row.refund_id,
          status: row.status,
          amount_minor: Number(row.amount_minor),
          transaction_reference: row.transaction_reference,
          last_error_code: row.last_error_code,
          completed_at: row.completed_at?.toISOString() ?? null,
        })),
        total: rows.length,
      };
    });
  }

  async grantConsent(
    caseId: string,
    actor: AuthenticatedUser,
    dto: GrantConsentDto,
  ): Promise<CaseConsent> {
    return this.dataSource.transaction(async (manager) => {
      await this.rls.applyActor(manager, actor.user_id);
      const serviceCase = await manager
        .getRepository(ServiceCase)
        .findOne({ where: { case_id: caseId } });
      if (!serviceCase) throw new NotFoundException('CASE_NOT_FOUND');
      this.assertOwner(actor, serviceCase, 'consent');
      const policy = await this.catalog.activePolicy(manager, 'consent');
      if (!policy) {
        throw new ServiceUnavailableException('CONSENT_POLICY_NOT_CONFIGURED');
      }
      this.approval.assertLegalApproved(
        policy,
        'CONSENT_TEXT_NOT_LEGALLY_APPROVED',
      );
      if (
        /health.?record/i.test(dto.purpose) ||
        dto.scopes.some((scope) => /health.?record/i.test(scope))
      ) {
        await this.healthRecords.assertNoHealthRecordAccess(
          actor,
          { caseId, source: 'consent.grant' },
          manager,
        );
      }
      if (
        !this.consentBoundary.isActive({
          approval_status: 'awaiting_legal_approval',
        } as CaseConsent)
      ) {
        // Immutable events must not be inferred from a draft case or payment.
        await this.metrics.increment(manager, 'consent.implicit_access_denied');
      }
      const maxTtl = requiredPositiveInt(policy.config, 'max_ttl_minutes');
      const version = requiredString(policy.config, 'policy_version');
      const approved = requiredObject(policy.config, 'approved_purposes');
      const purposeConfig = approved[dto.purpose];
      if (
        typeof purposeConfig !== 'object' ||
        purposeConfig === null ||
        Array.isArray(purposeConfig)
      ) {
        throw new BadRequestException('CONSENT_PURPOSE_NOT_APPROVED');
      }
      const entry = purposeConfig as Record<string, unknown>;
      const allowedScopes = entry.scopes;
      const textVersion = requiredString(entry, 'text_version');
      if (
        !Array.isArray(allowedScopes) ||
        !dto.scopes.length ||
        !dto.scopes.every((scope) => allowedScopes.includes(scope))
      ) {
        throw new BadRequestException('CONSENT_SCOPE_REJECTED');
      }
      const ttl = Math.min(dto.requestedTtlMinutes, maxTtl);
      const now = new Date();
      const policySnapshot = await this.policies.snapshot(manager);
      const repo = manager.getRepository(CaseConsent);
      const row = await repo.save(
        repo.create({
          case_id: caseId,
          patient_user_id:
            serviceCase.patient_user_id ?? serviceCase.owner_user_id,
          purpose: dto.purpose,
          scopes: dto.scopes,
          policy_version: version,
          status: 'granted',
          granted_at: now,
          expires_at: new Date(now.getTime() + ttl * 60_000),
          revoked_at: null,
          revoked_by: null,
          consent_text_version: textVersion,
          approved_purpose_version: version,
          policy_snapshot: policySnapshot as unknown as Record<string, unknown>,
          source: 'patient_api',
          // The patient accepts existing wording; this is not a new legal
          // approval. Only an already legally approved current policy can
          // supply that status. No client field controls it.
          approval_status:
            policy.approval_status === 'legal_approved'
              ? 'legal_approved'
              : 'awaiting_legal_approval',
          supersedes_consent_id: null,
          revocation_reason: null,
        }),
      );
      const events = manager.getRepository(CaseConsentEvent);
      await events.save(
        events.create({
          case_id: caseId,
          consent_id: row.consent_id,
          event_type: 'granted',
          actor_user_id: actor.user_id,
          purpose: dto.purpose,
          scopes: dto.scopes,
          policy_version: version,
          metadata: safeMetadata({ text_version: textVersion }),
        }),
      );
      this.logs.log({
        event: 'consent.granted',
        caseId,
        correlationId: null,
        actor_id: actor.user_id,
        policy_version: version,
      });
      await this.audit.log({
        entityManager: manager,
        entityType: 'service_case_consent',
        entityId: row.consent_id,
        action: 'consent.granted',
        userId: actor.user_id,
        payload: safeMetadata({
          case_id: caseId,
          purpose: dto.purpose,
          policy_version: version,
        }),
      });
      return row;
    });
  }

  async revokeConsent(
    caseId: string,
    consentId: string,
    actor: AuthenticatedUser,
  ): Promise<CaseConsent> {
    return this.dataSource.transaction(async (manager) => {
      await this.rls.applyActor(manager, actor.user_id);
      const serviceCase = await manager
        .getRepository(ServiceCase)
        .findOne({ where: { case_id: caseId } });
      if (!serviceCase) throw new NotFoundException('CASE_NOT_FOUND');
      this.assertOwner(actor, serviceCase, 'consent');
      const repo = manager.getRepository(CaseConsent);
      const row = await repo.findOne({
        where: { consent_id: consentId, case_id: caseId },
      });
      if (!row) throw new NotFoundException('CONSENT_NOT_FOUND');
      if (row.status !== 'withdrawn') {
        row.status = 'withdrawn';
        row.revoked_at = new Date();
        row.revoked_by = actor.user_id;
        await repo.save(row);
        const events = manager.getRepository(CaseConsentEvent);
        await events.save(
          events.create({
            case_id: caseId,
            consent_id: row.consent_id,
            event_type: 'revoked',
            actor_user_id: actor.user_id,
            purpose: row.purpose,
            scopes: row.scopes,
            policy_version: row.policy_version,
            metadata: safeMetadata({ reason_code: 'patient_revoked' }),
          }),
        );
        await this.audit.log({
          entityManager: manager,
          entityType: 'service_case_consent',
          entityId: row.consent_id,
          action: 'consent.revoked',
          userId: actor.user_id,
          payload: safeMetadata({ case_id: caseId, consent_id: consentId }),
        });
      }
      return row;
    });
  }
}
