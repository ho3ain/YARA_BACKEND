import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { EntityManager } from 'typeorm';

import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { UserRole } from '../../auth/enums/user-role.enum';
import { AuditService } from '../../audit/services/audit.service';
import { RlsContextService } from '../../security/services/rls-context.service';
import { ServiceTopic } from '../../service-case/entities/service-catalog.entity';
import type { ServiceDomain } from '../../service-case/constants';
import {
  ClinicalQuestion,
  ClinicalQuestionnaire,
  ClinicalRule,
  GovernanceEvent,
  QuestionnaireItem,
  SupportedCountry,
} from '../entities/intake.entities';
import type { GovernanceStatus } from '../intake.constants';
import type {
  ClinicalReviewDecisionDto,
  CreateClinicalRuleDto,
  CreateGovernanceTopicDto,
  CreateQuestionDto,
  CreateQuestionnaireDto,
  GovernanceSubmitDto,
  PublishGovernanceDto,
  RuleAstPreviewDto,
  StatusReasonDto,
  UpdateClinicalRuleDto,
  UpdateGovernanceTopicDto,
  UpdateQuestionDto,
  UpdateQuestionnaireDto,
  UpsertSupportedCountryDto,
} from '../dto/intake.dto';
import {
  ClinicalRuleEngineService,
  type AnswerSnapshotValue,
} from './clinical-rule-engine.service';

type GovernanceEntityKind = 'QUESTION' | 'QUESTIONNAIRE' | 'RULE' | 'TOPIC';

const MUTABLE_DRAFT_STATUSES: readonly string[] = [
  'DRAFT',
  'CHANGES_REQUESTED',
];
const REVIEWABLE_STATUSES: readonly string[] = [
  'SUBMITTED_FOR_REVIEW',
  'CLINICAL_REVIEW',
];

@Injectable()
export class IntakeGovernanceService {
  constructor(
    private readonly rls: RlsContextService,
    private readonly audit: AuditService,
    private readonly ruleEngine: ClinicalRuleEngineService,
  ) {}

  private runScoped<T>(
    actor: AuthenticatedUser,
    work: (manager: EntityManager) => Promise<T>,
  ): Promise<T> {
    if (actor.role === UserRole.ADMIN || actor.role === UserRole.SUPER_ADMIN) {
      return this.rls.withAdmin(actor, work);
    }
    return this.rls.withActor(work, actor.user_id);
  }

  private async recordEvent(
    manager: EntityManager,
    params: {
      entityType: GovernanceEntityKind;
      entityId: string;
      entityKey: string;
      entityVersion: number;
      fromStatus: string | null;
      toStatus: string;
      actor: AuthenticatedUser;
      reason: string;
      metadata?: Record<string, unknown>;
    },
  ): Promise<void> {
    await manager.getRepository(GovernanceEvent).save({
      entity_type: params.entityType,
      entity_id: params.entityId,
      entity_key: params.entityKey,
      entity_version: params.entityVersion,
      from_status: params.fromStatus,
      to_status: params.toStatus,
      actor_user_id: params.actor.user_id,
      actor_role: params.actor.role,
      reason: params.reason,
      metadata: params.metadata ?? {},
    });
    await this.audit.log({
      entityType: `intake_${params.entityType.toLowerCase()}`,
      entityId: params.entityId,
      action: `intake.${params.entityType.toLowerCase()}.${params.toStatus.toLowerCase()}`,
      userId: params.actor.user_id,
      payload: {
        entity_key: params.entityKey,
        version: params.entityVersion,
        from_status: params.fromStatus,
        to_status: params.toStatus,
      },
      entityManager: manager,
    });
  }

  private assertNotSelfApproval(
    actor: AuthenticatedUser,
    record: { created_by: string | null; submitted_by: string | null },
  ): void {
    if (
      (record.created_by && record.created_by === actor.user_id) ||
      (record.submitted_by && record.submitted_by === actor.user_id)
    ) {
      throw new ForbiddenException('SELF_APPROVAL_FORBIDDEN');
    }
  }

  private async assertClinicalSpecialist(
    manager: EntityManager,
    actor: AuthenticatedUser,
  ): Promise<void> {
    if (actor.role !== UserRole.DOCTOR && actor.role !== UserRole.PHARMACIST) {
      throw new ForbiddenException('CLINICAL_SPECIALIST_ROLE_REQUIRED');
    }
    const rows = await manager.query<Array<{ eligible: boolean }>>(
      `SELECT user_profiles.provider_is_eligible($1::uuid, NULL) AS eligible`,
      [actor.user_id],
    );
    if (!rows[0]?.eligible) {
      throw new ForbiddenException('CLINICAL_AUTHORITY_NOT_VERIFIED');
    }
  }

  private assertPublisherSeparation(
    actor: AuthenticatedUser,
    record: { clinical_reviewed_by: string | null },
  ): void {
    if (!record.clinical_reviewed_by) {
      throw new ConflictException('CLINICAL_APPROVAL_REQUIRED_BEFORE_PUBLISH');
    }
    if (record.clinical_reviewed_by === actor.user_id) {
      throw new ForbiddenException(
        'SEPARATION_OF_DUTIES_PUBLISHER_CANNOT_BE_APPROVER',
      );
    }
  }

  /* ═══════════════════════════════════════════════════════════════════
   * 1. Question Bank
   * ═══════════════════════════════════════════════════════════════════ */

  listQuestions(
    actor: AuthenticatedUser,
    filters?:
      | string
      | {
          status?: string;
          search?: string;
          clinical_category?: string;
          question_type?: string;
          sensitivity_level?: string;
        },
  ) {
    const f =
      typeof filters === 'string' ? { status: filters } : (filters ?? {});
    return this.runScoped(actor, (manager) => {
      const qb = manager
        .getRepository(ClinicalQuestion)
        .createQueryBuilder('q');
      if (f.status) {
        qb.andWhere('q.governance_status = :status', { status: f.status });
      }
      if (f.clinical_category) {
        qb.andWhere('q.clinical_category = :cat', {
          cat: f.clinical_category,
        });
      }
      if (f.question_type) {
        qb.andWhere('q.question_type = :qtype', { qtype: f.question_type });
      }
      if (f.sensitivity_level) {
        qb.andWhere('q.sensitivity_level = :sens', {
          sens: f.sensitivity_level,
        });
      }
      if (f.search && f.search.trim()) {
        const term = `%${f.search.trim().toLowerCase()}%`;
        qb.andWhere(
          `(LOWER(q.question_key) LIKE :term OR LOWER(q.label_fa) LIKE :term OR LOWER(q.label_en) LIKE :term OR LOWER(q.clinical_category) LIKE :term)`,
          { term },
        );
      }
      return qb
        .orderBy('q.question_key', 'ASC')
        .addOrderBy('q.version', 'DESC')
        .getMany();
    });
  }

  createQuestion(actor: AuthenticatedUser, dto: CreateQuestionDto) {
    return this.runScoped(actor, async (manager) => {
      const repo = manager.getRepository(ClinicalQuestion);
      const latest = await repo.findOne({
        where: { question_key: dto.question_key },
        order: { version: 'DESC' },
      });
      const version = (latest?.version ?? 0) + 1;
      const saved = await repo.save(
        repo.create({
          question_key: dto.question_key.trim(),
          version,
          parent_version_id: latest?.question_id ?? null,
          label_fa: dto.label_fa.trim(),
          label_en: dto.label_en.trim(),
          help_text_fa: dto.help_text_fa?.trim() ?? null,
          help_text_en: dto.help_text_en?.trim() ?? null,
          question_type: dto.question_type,
          options: dto.options ?? [],
          special_options: dto.special_options ?? {
            none_of_the_above: false,
            unknown: false,
            declined: false,
          },
          validation_rules: dto.validation_rules ?? {},
          sensitivity_level: dto.sensitivity_level ?? 'standard',
          is_phi: dto.is_phi ?? true,
          clinical_category: dto.clinical_category ?? 'general',
          tags: dto.tags ?? [],
          usage_scope: dto.usage_scope ?? 'topic_intake',
          retention_policy_key: dto.retention_policy_key ?? 'standard_clinical',
          ai_allowed: false,
          reusable: dto.reusable ?? true,
          governance_status: 'DRAFT',
          change_summary: dto.change_summary ?? '',
          created_by: actor.user_id,
          row_version: 1,
        }),
      );
      await this.recordEvent(manager, {
        entityType: 'QUESTION',
        entityId: saved.question_id,
        entityKey: saved.question_key,
        entityVersion: saved.version,
        fromStatus: null,
        toStatus: 'DRAFT',
        actor,
        reason: dto.change_summary ?? 'created_draft',
      });
      return saved;
    });
  }

  updateQuestion(
    actor: AuthenticatedUser,
    questionId: string,
    dto: UpdateQuestionDto,
  ) {
    return this.runScoped(actor, async (manager) => {
      const repo = manager.getRepository(ClinicalQuestion);
      const q = await repo.findOne({
        where: { question_id: questionId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!q) throw new NotFoundException('QUESTION_NOT_FOUND');
      if (q.row_version !== dto.expected_row_version) {
        throw new ConflictException('STALE_ROW_VERSION');
      }
      if (!MUTABLE_DRAFT_STATUSES.includes(q.governance_status)) {
        throw new ConflictException('PUBLISHED_OR_LOCKED_VERSION_IMMUTABLE');
      }
      if (dto.label_fa !== undefined) q.label_fa = dto.label_fa.trim();
      if (dto.label_en !== undefined) q.label_en = dto.label_en.trim();
      if (dto.help_text_fa !== undefined) q.help_text_fa = dto.help_text_fa;
      if (dto.help_text_en !== undefined) q.help_text_en = dto.help_text_en;
      if (dto.question_type !== undefined) q.question_type = dto.question_type;
      if (dto.options !== undefined) q.options = dto.options;
      if (dto.special_options !== undefined)
        q.special_options = dto.special_options;
      if (dto.validation_rules !== undefined)
        q.validation_rules = dto.validation_rules;
      if (dto.sensitivity_level !== undefined)
        q.sensitivity_level = dto.sensitivity_level;
      if (dto.is_phi !== undefined) q.is_phi = dto.is_phi;
      if (dto.clinical_category !== undefined)
        q.clinical_category = dto.clinical_category;
      if (dto.tags !== undefined) q.tags = dto.tags;
      if (dto.usage_scope !== undefined) q.usage_scope = dto.usage_scope;
      if (dto.retention_policy_key !== undefined)
        q.retention_policy_key = dto.retention_policy_key;
      if (dto.reusable !== undefined) q.reusable = dto.reusable;
      if (dto.change_summary !== undefined)
        q.change_summary = dto.change_summary;
      q.ai_allowed = false;
      q.row_version += 1;
      return repo.save(q);
    });
  }

  createNewQuestionVersion(actor: AuthenticatedUser, questionId: string) {
    return this.runScoped(actor, async (manager) => {
      const repo = manager.getRepository(ClinicalQuestion);
      const source = await repo.findOne({ where: { question_id: questionId } });
      if (!source) throw new NotFoundException('QUESTION_NOT_FOUND');
      const latest = await repo.findOne({
        where: { question_key: source.question_key },
        order: { version: 'DESC' },
      });
      const version = (latest?.version ?? source.version) + 1;
      const cloned = await repo.save(
        repo.create({
          question_key: source.question_key,
          version,
          parent_version_id: source.question_id,
          label_fa: source.label_fa,
          label_en: source.label_en,
          help_text_fa: source.help_text_fa,
          help_text_en: source.help_text_en,
          question_type: source.question_type,
          options: source.options,
          special_options: source.special_options,
          validation_rules: source.validation_rules,
          sensitivity_level: source.sensitivity_level,
          is_phi: source.is_phi,
          clinical_category: source.clinical_category,
          tags: source.tags,
          usage_scope: source.usage_scope,
          retention_policy_key: source.retention_policy_key,
          ai_allowed: false,
          reusable: source.reusable,
          governance_status: 'DRAFT',
          change_summary: `Branched from v${source.version}`,
          created_by: actor.user_id,
          row_version: 1,
        }),
      );
      await this.recordEvent(manager, {
        entityType: 'QUESTION',
        entityId: cloned.question_id,
        entityKey: cloned.question_key,
        entityVersion: cloned.version,
        fromStatus: null,
        toStatus: 'DRAFT',
        actor,
        reason: `new_version_from_${source.version}`,
      });
      return cloned;
    });
  }

  duplicateQuestion(actor: AuthenticatedUser, questionId: string) {
    return this.runScoped(actor, async (manager) => {
      const repo = manager.getRepository(ClinicalQuestion);
      const source = await repo.findOne({ where: { question_id: questionId } });
      if (!source) throw new NotFoundException('QUESTION_NOT_FOUND');
      const copyKey =
        `${source.question_key}_copy_${Date.now().toString(36)}`.slice(0, 118);
      const dup = await repo.save(
        repo.create({
          question_key: copyKey,
          version: 1,
          parent_version_id: null,
          label_fa: `${source.label_fa} (کپی)`,
          label_en: `${source.label_en} (Copy)`,
          help_text_fa: source.help_text_fa,
          help_text_en: source.help_text_en,
          question_type: source.question_type,
          options: source.options,
          special_options: source.special_options,
          validation_rules: source.validation_rules,
          sensitivity_level: source.sensitivity_level,
          is_phi: source.is_phi,
          clinical_category: source.clinical_category,
          tags: source.tags,
          usage_scope: source.usage_scope,
          retention_policy_key: source.retention_policy_key,
          ai_allowed: false,
          reusable: source.reusable,
          governance_status: 'DRAFT',
          change_summary: `Duplicated from ${source.question_key} v${source.version}`,
          created_by: actor.user_id,
          row_version: 1,
        }),
      );
      await this.recordEvent(manager, {
        entityType: 'QUESTION',
        entityId: dup.question_id,
        entityKey: dup.question_key,
        entityVersion: dup.version,
        fromStatus: null,
        toStatus: 'DRAFT',
        actor,
        reason: `duplicated_from_${source.question_key}`,
      });
      return dup;
    });
  }

  listApprovedQuestions(actor: AuthenticatedUser) {
    return this.runScoped(actor, async (manager) => {
      if (
        actor.role === UserRole.DOCTOR ||
        actor.role === UserRole.PHARMACIST
      ) {
        await this.assertClinicalSpecialist(manager, actor);
      }
      return manager.getRepository(ClinicalQuestion).find({
        where: { governance_status: 'PUBLISHED' },
        order: { clinical_category: 'ASC', question_key: 'ASC' },
      });
    });
  }

  proposeQuestionByDoctor(actor: AuthenticatedUser, dto: CreateQuestionDto) {
    return this.runScoped(actor, async (manager) => {
      await this.assertClinicalSpecialist(manager, actor);
      const repo = manager.getRepository(ClinicalQuestion);
      const latest = await repo.findOne({
        where: { question_key: dto.question_key },
        order: { version: 'DESC' },
      });
      const version = (latest?.version ?? 0) + 1;
      const submitNow = dto.submit_for_review === true;
      const saved = await repo.save(
        repo.create({
          question_key: dto.question_key.trim(),
          version,
          parent_version_id: latest?.question_id ?? null,
          label_fa: dto.label_fa.trim(),
          label_en: dto.label_en.trim(),
          help_text_fa: dto.help_text_fa?.trim() ?? null,
          help_text_en: dto.help_text_en?.trim() ?? null,
          question_type: dto.question_type,
          options: dto.options ?? [],
          special_options: dto.special_options ?? {
            none_of_the_above: false,
            unknown: false,
            declined: false,
          },
          validation_rules: dto.validation_rules ?? {},
          sensitivity_level: dto.sensitivity_level ?? 'standard',
          is_phi: dto.is_phi ?? true,
          clinical_category: dto.clinical_category ?? 'general',
          tags: dto.tags ?? [],
          usage_scope: dto.usage_scope ?? 'topic_intake',
          retention_policy_key: dto.retention_policy_key ?? 'standard_clinical',
          ai_allowed: false,
          reusable: dto.reusable ?? true,
          governance_status: submitNow ? 'SUBMITTED_FOR_REVIEW' : 'DRAFT',
          change_summary:
            dto.change_summary ?? 'Proposed by clinical specialist',
          created_by: actor.user_id,
          submitted_by: submitNow ? actor.user_id : null,
          submitted_at: submitNow ? new Date() : null,
          row_version: 1,
        }),
      );
      await this.recordEvent(manager, {
        entityType: 'QUESTION',
        entityId: saved.question_id,
        entityKey: saved.question_key,
        entityVersion: saved.version,
        fromStatus: null,
        toStatus: saved.governance_status,
        actor,
        reason: submitNow
          ? 'clinical_specialist_proposed_and_submitted'
          : 'clinical_specialist_proposed_draft',
      });
      return saved;
    });
  }

  /* ═══════════════════════════════════════════════════════════════════
   * 2. Clinical Questionnaires + Ordered Items
   * ═══════════════════════════════════════════════════════════════════ */

  listQuestionnaires(actor: AuthenticatedUser, status?: string) {
    return this.runScoped(actor, async (manager) => {
      const rows = await manager.getRepository(ClinicalQuestionnaire).find({
        where: status ? { governance_status: status as GovernanceStatus } : {},
        order: { questionnaire_key: 'ASC', version: 'DESC' },
      });
      const itemsRepo = manager.getRepository(QuestionnaireItem);
      const qRepo = manager.getRepository(ClinicalQuestion);
      const results: Array<Record<string, unknown>> = [];
      for (const qn of rows) {
        const items = await itemsRepo.find({
          where: { questionnaire_id: qn.questionnaire_id },
          order: { sort_order: 'ASC' },
        });
        const questions = items.length
          ? await qRepo
              .createQueryBuilder('q')
              .where('q.question_id IN (:...ids)', {
                ids: items.map((i) => i.question_id),
              })
              .getMany()
          : [];
        const qById = new Map(questions.map((q) => [q.question_id, q]));
        results.push({
          ...qn,
          items: items.map((item) => ({
            ...item,
            question: qById.get(item.question_id) ?? null,
          })),
        });
      }
      return results;
    });
  }

  createQuestionnaire(actor: AuthenticatedUser, dto: CreateQuestionnaireDto) {
    return this.runScoped(actor, async (manager) => {
      const repo = manager.getRepository(ClinicalQuestionnaire);
      const latest = await repo.findOne({
        where: { questionnaire_key: dto.questionnaire_key },
        order: { version: 'DESC' },
      });
      const version = (latest?.version ?? 0) + 1;
      const saved = await repo.save(
        repo.create({
          questionnaire_key: dto.questionnaire_key.trim(),
          version,
          parent_version_id: latest?.questionnaire_id ?? null,
          title_fa: dto.title_fa.trim(),
          title_en: dto.title_en.trim(),
          description_fa: dto.description_fa?.trim() ?? null,
          description_en: dto.description_en?.trim() ?? null,
          topic_id: dto.topic_id ?? null,
          service_domain: dto.service_domain ?? 'medical_services',
          sections: dto.sections ?? [
            {
              section_key: 'main',
              title_fa: 'ارزیابی بالینی',
              title_en: 'Clinical Intake',
              sort_order: 0,
            },
          ],
          clinical_safety_notices: dto.clinical_safety_notices ?? {},
          retention_policy_key: dto.retention_policy_key ?? 'standard_clinical',
          governance_status: 'DRAFT',
          change_summary: dto.change_summary ?? '',
          created_by: actor.user_id,
          row_version: 1,
        }),
      );
      if (dto.items?.length) {
        await this.replaceQuestionnaireItems(
          manager,
          saved.questionnaire_id,
          dto.items,
        );
      }
      await this.recordEvent(manager, {
        entityType: 'QUESTIONNAIRE',
        entityId: saved.questionnaire_id,
        entityKey: saved.questionnaire_key,
        entityVersion: saved.version,
        fromStatus: null,
        toStatus: 'DRAFT',
        actor,
        reason: dto.change_summary ?? 'created_draft',
      });
      return saved;
    });
  }

  updateQuestionnaire(
    actor: AuthenticatedUser,
    questionnaireId: string,
    dto: UpdateQuestionnaireDto,
  ) {
    return this.runScoped(actor, async (manager) => {
      const repo = manager.getRepository(ClinicalQuestionnaire);
      const qn = await repo.findOne({
        where: { questionnaire_id: questionnaireId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!qn) throw new NotFoundException('QUESTIONNAIRE_NOT_FOUND');
      if (qn.row_version !== dto.expected_row_version) {
        throw new ConflictException('STALE_ROW_VERSION');
      }
      if (!MUTABLE_DRAFT_STATUSES.includes(qn.governance_status)) {
        throw new ConflictException('PUBLISHED_OR_LOCKED_VERSION_IMMUTABLE');
      }
      if (dto.title_fa !== undefined) qn.title_fa = dto.title_fa.trim();
      if (dto.title_en !== undefined) qn.title_en = dto.title_en.trim();
      if (dto.description_fa !== undefined)
        qn.description_fa = dto.description_fa;
      if (dto.description_en !== undefined)
        qn.description_en = dto.description_en;
      if (dto.topic_id !== undefined) qn.topic_id = dto.topic_id;
      if (dto.sections !== undefined) qn.sections = dto.sections;
      if (dto.clinical_safety_notices !== undefined)
        qn.clinical_safety_notices = dto.clinical_safety_notices;
      if (dto.retention_policy_key !== undefined)
        qn.retention_policy_key = dto.retention_policy_key;
      if (dto.change_summary !== undefined)
        qn.change_summary = dto.change_summary;
      qn.row_version += 1;
      const saved = await repo.save(qn);
      if (dto.items !== undefined) {
        await this.replaceQuestionnaireItems(
          manager,
          saved.questionnaire_id,
          dto.items,
        );
      }
      return saved;
    });
  }

  createNewQuestionnaireVersion(
    actor: AuthenticatedUser,
    questionnaireId: string,
  ) {
    return this.runScoped(actor, async (manager) => {
      const repo = manager.getRepository(ClinicalQuestionnaire);
      const itemRepo = manager.getRepository(QuestionnaireItem);
      const source = await repo.findOne({
        where: { questionnaire_id: questionnaireId },
      });
      if (!source) throw new NotFoundException('QUESTIONNAIRE_NOT_FOUND');
      const latest = await repo.findOne({
        where: { questionnaire_key: source.questionnaire_key },
        order: { version: 'DESC' },
      });
      const version = (latest?.version ?? source.version) + 1;
      const cloned = await repo.save(
        repo.create({
          questionnaire_key: source.questionnaire_key,
          version,
          parent_version_id: source.questionnaire_id,
          title_fa: source.title_fa,
          title_en: source.title_en,
          description_fa: source.description_fa,
          description_en: source.description_en,
          topic_id: source.topic_id,
          service_domain: source.service_domain,
          sections: source.sections,
          clinical_safety_notices: source.clinical_safety_notices,
          retention_policy_key: source.retention_policy_key,
          governance_status: 'DRAFT',
          change_summary: `Branched from v${source.version}`,
          created_by: actor.user_id,
          row_version: 1,
        }),
      );
      const sourceItems = await itemRepo.find({
        where: { questionnaire_id: source.questionnaire_id },
        order: { sort_order: 'ASC' },
      });
      for (const item of sourceItems) {
        await itemRepo.save(
          itemRepo.create({
            questionnaire_id: cloned.questionnaire_id,
            question_id: item.question_id,
            question_version: item.question_version,
            section_key: item.section_key,
            sort_order: item.sort_order,
            required: item.required,
            visibility_rule: item.visibility_rule,
            override_validation: item.override_validation,
          }),
        );
      }
      await this.recordEvent(manager, {
        entityType: 'QUESTIONNAIRE',
        entityId: cloned.questionnaire_id,
        entityKey: cloned.questionnaire_key,
        entityVersion: cloned.version,
        fromStatus: null,
        toStatus: 'DRAFT',
        actor,
        reason: `new_version_from_${source.version}`,
      });
      return cloned;
    });
  }

  private async replaceQuestionnaireItems(
    manager: EntityManager,
    questionnaireId: string,
    items: CreateQuestionnaireDto['items'],
  ): Promise<void> {
    const itemRepo = manager.getRepository(QuestionnaireItem);
    const qRepo = manager.getRepository(ClinicalQuestion);
    await itemRepo.delete({ questionnaire_id: questionnaireId });
    if (!items?.length) return;
    const graphNodes: Array<{
      question_key: string;
      visibility_rule?: Record<string, unknown> | null;
    }> = [];
    for (const input of items) {
      const q = await qRepo.findOne({
        where: { question_id: input.question_id },
      });
      if (!q) {
        throw new BadRequestException(
          `QUESTION_NOT_FOUND:${input.question_id}`,
        );
      }
      if (
        input.visibility_rule &&
        Object.keys(input.visibility_rule).length > 0
      ) {
        this.ruleEngine.validateAst(input.visibility_rule);
      }
      graphNodes.push({
        question_key: q.question_key,
        visibility_rule: input.visibility_rule ?? null,
      });
      await itemRepo.save(
        itemRepo.create({
          questionnaire_id: questionnaireId,
          question_id: q.question_id,
          question_version: q.version,
          section_key: input.section_key ?? 'main',
          sort_order: input.sort_order,
          required: input.required ?? false,
          visibility_rule: input.visibility_rule ?? null,
          override_validation: input.override_validation ?? null,
        }),
      );
    }
    this.ruleEngine.validateVisibilityGraph(graphNodes);
  }

  /* ═══════════════════════════════════════════════════════════════════
   * 3. Deterministic Clinical Rules
   * ═══════════════════════════════════════════════════════════════════ */

  listRules(actor: AuthenticatedUser, questionnaireId?: string) {
    return this.runScoped(actor, (manager) =>
      manager.getRepository(ClinicalRule).find({
        where: questionnaireId ? { questionnaire_id: questionnaireId } : {},
        order: { priority: 'ASC', rule_key: 'ASC', version: 'DESC' },
      }),
    );
  }

  previewRuleAst(actor: AuthenticatedUser, dto: RuleAstPreviewDto) {
    this.ruleEngine.validateAst(dto.condition_ast);
    const map = new Map<string, AnswerSnapshotValue>(
      Object.entries(dto.sample_answers ?? {}),
    );
    return this.runScoped(actor, async (manager) => {
      const graphCtx = await this.loadRuleGraphContextWithin(
        manager,
        dto.questionnaire_id,
      );
      const analysis = this.ruleEngine.analyzeRuleGraph({
        candidateRule: {
          rule_id: dto.rule_id,
          rule_key: dto.rule_key,
          rule_type: dto.rule_type ?? 'VISIBILITY',
          condition_ast: dto.condition_ast,
          effect_payload: dto.effect_payload ?? {},
        },
        ...graphCtx,
      });
      return {
        valid:
          analysis.circular_dependencies.length === 0 &&
          analysis.conflicts.length === 0,
        referenced_fields: [
          ...this.ruleEngine.extractReferencedFields(dto.condition_ast),
        ],
        matched: this.ruleEngine.evaluateAst(
          dto.condition_ast,
          map,
          dto.sample_context ?? {},
        ),
        circular_dependencies: analysis.circular_dependencies,
        conflicts: analysis.conflicts,
      };
    });
  }

  private async assertRuleFieldsExist(
    manager: EntityManager,
    ast: Record<string, unknown>,
    questionnaireId: string | null | undefined,
  ): Promise<void> {
    const referenced = this.ruleEngine.extractReferencedFields(ast);
    if (referenced.size === 0) return;

    const knownKeys = new Set<string>();
    const allQuestions = await manager
      .getRepository(ClinicalQuestion)
      .createQueryBuilder('q')
      .select('DISTINCT q.question_key', 'question_key')
      .getRawMany<{ question_key: string }>();
    for (const row of allQuestions) knownKeys.add(row.question_key);

    if (questionnaireId) {
      const items = await manager
        .getRepository(QuestionnaireItem)
        .find({ where: { questionnaire_id: questionnaireId } });
      if (items.length > 0) {
        const qIds = items.map((i) => i.question_id);
        const itemQuestions = await manager
          .getRepository(ClinicalQuestion)
          .createQueryBuilder('q')
          .where('q.question_id IN (:...ids)', { ids: qIds })
          .getMany();
        const formKeys = new Set(itemQuestions.map((q) => q.question_key));
        for (const field of referenced) {
          if (!formKeys.has(field)) {
            throw new BadRequestException(
              `RULE_REFERENCES_UNKNOWN_QUESTION:${field}`,
            );
          }
        }
        return;
      }
    }

    for (const field of referenced) {
      if (!knownKeys.has(field)) {
        throw new BadRequestException(
          `RULE_REFERENCES_UNKNOWN_QUESTION:${field}`,
        );
      }
    }
  }

  private async loadRuleGraphContextWithin(
    manager: EntityManager,
    questionnaireId?: string | null,
  ) {
    const [questions, existingRules, visibilityRows] = await Promise.all([
      manager.getRepository(ClinicalQuestion).find({
        select: ['question_id', 'question_key'],
      }),
      manager.getRepository(ClinicalRule).find({
        where: questionnaireId ? { questionnaire_id: questionnaireId } : {},
      }),
      questionnaireId
        ? manager
            .getRepository(QuestionnaireItem)
            .find({ where: { questionnaire_id: questionnaireId } })
        : Promise.resolve([] as QuestionnaireItem[]),
    ]);
    const keyById = new Map(
      questions.map((q) => [q.question_id, q.question_key]),
    );
    const visibilityItems = visibilityRows
      .map((it) => ({
        question_key: keyById.get(it.question_id) ?? '',
        visibility_rule: it.visibility_rule,
      }))
      .filter((it) => Boolean(it.question_key));
    return { questions, existingRules, visibilityItems };
  }

  createRule(actor: AuthenticatedUser, dto: CreateClinicalRuleDto) {
    this.ruleEngine.validateAst(dto.condition_ast);
    return this.runScoped(actor, async (manager) => {
      await this.assertRuleFieldsExist(
        manager,
        dto.condition_ast,
        dto.questionnaire_id,
      );
      const graphCtx = await this.loadRuleGraphContextWithin(
        manager,
        dto.questionnaire_id,
      );
      this.ruleEngine.validateRuleGraphIntegrity({
        candidateRule: {
          rule_key: dto.rule_key.trim(),
          rule_type: dto.rule_type,
          condition_ast: dto.condition_ast,
          effect_payload: dto.effect_payload,
        },
        ...graphCtx,
      });
      const repo = manager.getRepository(ClinicalRule);
      const latest = await repo.findOne({
        where: { rule_key: dto.rule_key },
        order: { version: 'DESC' },
      });
      const version = (latest?.version ?? 0) + 1;
      const saved = await repo.save(
        repo.create({
          rule_key: dto.rule_key.trim(),
          version,
          questionnaire_id: dto.questionnaire_id ?? null,
          topic_id: dto.topic_id ?? null,
          name_fa: dto.name_fa.trim(),
          name_en: dto.name_en.trim(),
          rule_type: dto.rule_type,
          priority: dto.priority ?? 100,
          condition_ast: dto.condition_ast,
          effect_payload: dto.effect_payload,
          governance_status: 'DRAFT',
          change_summary: dto.change_summary ?? '',
          created_by: actor.user_id,
          row_version: 1,
        }),
      );
      await this.recordEvent(manager, {
        entityType: 'RULE',
        entityId: saved.rule_id,
        entityKey: saved.rule_key,
        entityVersion: saved.version,
        fromStatus: null,
        toStatus: 'DRAFT',
        actor,
        reason: dto.change_summary ?? 'created_draft',
      });
      return saved;
    });
  }

  updateRule(
    actor: AuthenticatedUser,
    ruleId: string,
    dto: UpdateClinicalRuleDto,
  ) {
    if (dto.condition_ast !== undefined) {
      this.ruleEngine.validateAst(dto.condition_ast);
    }
    return this.runScoped(actor, async (manager) => {
      const repo = manager.getRepository(ClinicalRule);
      const rule = await repo.findOne({
        where: { rule_id: ruleId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!rule) throw new NotFoundException('RULE_NOT_FOUND');
      if (rule.row_version !== dto.expected_row_version) {
        throw new ConflictException('STALE_ROW_VERSION');
      }
      if (!MUTABLE_DRAFT_STATUSES.includes(rule.governance_status)) {
        throw new ConflictException('PUBLISHED_OR_LOCKED_VERSION_IMMUTABLE');
      }
      const nextAst = dto.condition_ast ?? rule.condition_ast;
      const nextType = dto.rule_type ?? rule.rule_type;
      const nextPayload = dto.effect_payload ?? rule.effect_payload;
      if (dto.condition_ast !== undefined) {
        await this.assertRuleFieldsExist(
          manager,
          nextAst,
          rule.questionnaire_id,
        );
      }
      const graphCtx = await this.loadRuleGraphContextWithin(
        manager,
        rule.questionnaire_id,
      );
      this.ruleEngine.validateRuleGraphIntegrity({
        candidateRule: {
          rule_id: rule.rule_id,
          rule_key: rule.rule_key,
          rule_type: nextType,
          condition_ast: nextAst,
          effect_payload: nextPayload,
        },
        ...graphCtx,
      });
      if (dto.name_fa !== undefined) rule.name_fa = dto.name_fa.trim();
      if (dto.name_en !== undefined) rule.name_en = dto.name_en.trim();
      if (dto.rule_type !== undefined) rule.rule_type = dto.rule_type;
      if (dto.priority !== undefined) rule.priority = dto.priority;
      if (dto.condition_ast !== undefined)
        rule.condition_ast = dto.condition_ast;
      if (dto.effect_payload !== undefined)
        rule.effect_payload = dto.effect_payload;
      if (dto.change_summary !== undefined)
        rule.change_summary = dto.change_summary;
      rule.row_version += 1;
      return repo.save(rule);
    });
  }

  createNewRuleVersion(actor: AuthenticatedUser, ruleId: string) {
    return this.runScoped(actor, async (manager) => {
      const repo = manager.getRepository(ClinicalRule);
      const source = await repo.findOne({ where: { rule_id: ruleId } });
      if (!source) throw new NotFoundException('RULE_NOT_FOUND');
      const latest = await repo.findOne({
        where: { rule_key: source.rule_key },
        order: { version: 'DESC' },
      });
      const version = (latest?.version ?? source.version) + 1;
      const cloned = await repo.save(
        repo.create({
          rule_key: source.rule_key,
          version,
          questionnaire_id: source.questionnaire_id,
          topic_id: source.topic_id,
          name_fa: source.name_fa,
          name_en: source.name_en,
          rule_type: source.rule_type,
          priority: source.priority,
          condition_ast: source.condition_ast,
          effect_payload: source.effect_payload,
          governance_status: 'DRAFT',
          change_summary: `Branched from v${source.version}`,
          created_by: actor.user_id,
          row_version: 1,
        }),
      );
      await this.recordEvent(manager, {
        entityType: 'RULE',
        entityId: cloned.rule_id,
        entityKey: cloned.rule_key,
        entityVersion: cloned.version,
        fromStatus: null,
        toStatus: 'DRAFT',
        actor,
        reason: `new_version_from_${source.version}`,
      });
      return cloned;
    });
  }

  /* ═══════════════════════════════════════════════════════════════════
   * 4. Topic Governance (Canonical service_case.service_topics)
   * ═══════════════════════════════════════════════════════════════════ */

  listGovernanceTopics(actor: AuthenticatedUser) {
    return this.runScoped(actor, (manager) =>
      manager.getRepository(ServiceTopic).find({
        order: { sort_order: 'ASC', key: 'ASC', version: 'DESC' },
      }),
    );
  }

  createGovernanceTopic(
    actor: AuthenticatedUser,
    dto: CreateGovernanceTopicDto,
  ) {
    return this.runScoped(actor, async (manager) => {
      const repo = manager.getRepository(ServiceTopic);
      const domain: ServiceDomain = dto.domain ?? 'medical_services';
      const latest = await repo.findOne({
        where: { domain, key: dto.key },
        order: { version: 'DESC' },
      });
      const version = (latest?.version ?? 0) + 1;
      const saved = await repo.save(
        repo.create({
          domain,
          key: dto.key.trim(),
          name_fa: dto.name_fa.trim(),
          name_en: dto.name_en.trim(),
          description_fa: dto.description_fa ?? null,
          description_en: dto.description_en ?? null,
          topic_scope: dto.topic_scope ?? 'general',
          parent_topic_id: dto.parent_topic_id ?? null,
          service_type_keys: dto.service_type_keys ?? [],
          specialty_entry_id: dto.specialty_entry_id ?? null,
          required_provider_types: dto.required_provider_types ?? [],
          linked_questionnaire_id: dto.linked_questionnaire_id ?? null,
          allowed_document_types: dto.allowed_document_types ?? [],
          safety_rule_config: dto.safety_rule_config ?? {},
          eligibility_rules: dto.eligibility_rules ?? {},
          requires_clinical_intake: dto.requires_clinical_intake ?? true,
          out_of_scope: dto.out_of_scope ?? false,
          sort_order: dto.sort_order ?? 0,
          version,
          active: false,
          validation_status: 'pending',
          approval_status: 'awaiting_product_approval',
          governance_status: 'DRAFT',
          created_by: actor.user_id,
        }),
      );
      await this.recordEvent(manager, {
        entityType: 'TOPIC',
        entityId: saved.topic_id,
        entityKey: saved.key,
        entityVersion: saved.version,
        fromStatus: null,
        toStatus: 'DRAFT',
        actor,
        reason: 'created_topic_draft',
      });
      return saved;
    });
  }

  createNewTopicVersion(actor: AuthenticatedUser, topicId: string) {
    return this.runScoped(actor, async (manager) => {
      const repo = manager.getRepository(ServiceTopic);
      const source = await repo.findOne({ where: { topic_id: topicId } });
      if (!source) throw new NotFoundException('TOPIC_NOT_FOUND');
      const latest = await repo.findOne({
        where: { domain: source.domain, key: source.key },
        order: { version: 'DESC' },
      });
      const version = (latest?.version ?? source.version) + 1;
      const cloned = await repo.save(
        repo.create({
          domain: source.domain,
          key: source.key,
          name_fa: source.name_fa,
          name_en: source.name_en,
          description_fa: source.description_fa,
          description_en: source.description_en,
          topic_scope: source.topic_scope,
          parent_topic_id: source.parent_topic_id,
          service_type_keys: source.service_type_keys,
          specialty_entry_id: source.specialty_entry_id,
          required_provider_types: source.required_provider_types,
          linked_questionnaire_id: source.linked_questionnaire_id,
          allowed_document_types: source.allowed_document_types,
          safety_rule_config: source.safety_rule_config,
          eligibility_rules: source.eligibility_rules,
          requires_clinical_intake: source.requires_clinical_intake,
          out_of_scope: source.out_of_scope,
          sort_order: source.sort_order,
          version,
          active: false,
          validation_status: 'pending',
          approval_status: 'awaiting_product_approval',
          governance_status: 'DRAFT',
          created_by: actor.user_id,
        }),
      );
      await this.recordEvent(manager, {
        entityType: 'TOPIC',
        entityId: cloned.topic_id,
        entityKey: cloned.key,
        entityVersion: cloned.version,
        fromStatus: null,
        toStatus: 'DRAFT',
        actor,
        reason: `new_version_from_${source.version}`,
      });
      return cloned;
    });
  }

  updateGovernanceTopic(
    actor: AuthenticatedUser,
    topicId: string,
    dto: UpdateGovernanceTopicDto,
  ) {
    return this.runScoped(actor, async (manager) => {
      const repo = manager.getRepository(ServiceTopic);
      const topic = await repo.findOne({
        where: { topic_id: topicId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!topic) throw new NotFoundException('TOPIC_NOT_FOUND');
      if (!MUTABLE_DRAFT_STATUSES.includes(topic.governance_status)) {
        throw new ConflictException('PUBLISHED_OR_LOCKED_VERSION_IMMUTABLE');
      }
      if (dto.name_fa !== undefined) topic.name_fa = dto.name_fa.trim();
      if (dto.name_en !== undefined) topic.name_en = dto.name_en.trim();
      if (dto.description_fa !== undefined)
        topic.description_fa = dto.description_fa;
      if (dto.description_en !== undefined)
        topic.description_en = dto.description_en;
      if (dto.topic_scope !== undefined) topic.topic_scope = dto.topic_scope;
      if (dto.service_type_keys !== undefined)
        topic.service_type_keys = dto.service_type_keys;
      if (dto.specialty_entry_id !== undefined)
        topic.specialty_entry_id = dto.specialty_entry_id;
      if (dto.required_provider_types !== undefined)
        topic.required_provider_types = dto.required_provider_types;
      if (dto.linked_questionnaire_id !== undefined)
        topic.linked_questionnaire_id = dto.linked_questionnaire_id;
      if (dto.allowed_document_types !== undefined)
        topic.allowed_document_types = dto.allowed_document_types;
      if (dto.safety_rule_config !== undefined)
        topic.safety_rule_config = dto.safety_rule_config;
      if (dto.eligibility_rules !== undefined)
        topic.eligibility_rules = dto.eligibility_rules;
      if (dto.requires_clinical_intake !== undefined)
        topic.requires_clinical_intake = dto.requires_clinical_intake;
      if (dto.out_of_scope !== undefined) topic.out_of_scope = dto.out_of_scope;
      if (dto.sort_order !== undefined) topic.sort_order = dto.sort_order;
      return repo.save(topic);
    });
  }

  /* ═══════════════════════════════════════════════════════════════════
   * 5. Unified Clinical Review & Publication Workflow (SoD enforced)
   * ═══════════════════════════════════════════════════════════════════ */

  submitEntityForReview(
    actor: AuthenticatedUser,
    entityType: GovernanceEntityKind,
    entityId: string,
    dto: GovernanceSubmitDto,
  ) {
    return this.runScoped(actor, async (manager) => {
      const entity = await this.loadForWrite(manager, entityType, entityId);
      if (!MUTABLE_DRAFT_STATUSES.includes(entity.governance_status)) {
        throw new ConflictException('INVALID_SUBMIT_STATE');
      }
      if (entityType === 'QUESTIONNAIRE') {
        const items = await manager
          .getRepository(QuestionnaireItem)
          .find({ where: { questionnaire_id: entityId } });
        if (items.length === 0) {
          throw new BadRequestException(
            'QUESTIONNAIRE_REQUIRES_AT_LEAST_ONE_ITEM',
          );
        }
        const graphCtx = await this.loadRuleGraphContextWithin(
          manager,
          entityId,
        );
        this.ruleEngine.validateRuleGraphIntegrity(graphCtx);
      } else if (entityType === 'RULE') {
        const r = entity as ClinicalRule;
        const graphCtx = await this.loadRuleGraphContextWithin(
          manager,
          r.questionnaire_id,
        );
        this.ruleEngine.validateRuleGraphIntegrity({
          candidateRule: {
            rule_id: r.rule_id,
            rule_key: r.rule_key,
            rule_type: r.rule_type,
            condition_ast: r.condition_ast,
            effect_payload: r.effect_payload,
          },
          ...graphCtx,
        });
      }
      const prev = entity.governance_status;
      entity.governance_status = 'SUBMITTED_FOR_REVIEW';
      entity.submitted_by = actor.user_id;
      entity.submitted_at = new Date();
      if (dto.change_reason) entity.change_reason = dto.change_reason;
      const saved = await this.saveEntity(manager, entityType, entity);
      await this.recordEvent(manager, {
        entityType,
        entityId,
        entityKey: this.keyOf(entityType, entity),
        entityVersion: entity.version,
        fromStatus: prev,
        toStatus: 'SUBMITTED_FOR_REVIEW',
        actor,
        reason: dto.change_reason ?? 'submitted_for_clinical_review',
      });
      return saved;
    });
  }

  listClinicalReviewQueue(actor: AuthenticatedUser) {
    return this.runScoped(actor, async (manager) => {
      const statuses: GovernanceStatus[] = [
        'SUBMITTED_FOR_REVIEW',
        'CLINICAL_REVIEW',
      ];
      const [questions, questionnaires, rules, topics] = await Promise.all([
        manager
          .getRepository(ClinicalQuestion)
          .createQueryBuilder('q')
          .where('q.governance_status IN (:...s)', { s: statuses })
          .orderBy('q.submitted_at', 'ASC')
          .getMany(),
        manager
          .getRepository(ClinicalQuestionnaire)
          .createQueryBuilder('qn')
          .where('qn.governance_status IN (:...s)', { s: statuses })
          .orderBy('qn.submitted_at', 'ASC')
          .getMany(),
        manager
          .getRepository(ClinicalRule)
          .createQueryBuilder('r')
          .where('r.governance_status IN (:...s)', { s: statuses })
          .orderBy('r.submitted_at', 'ASC')
          .getMany(),
        manager
          .getRepository(ServiceTopic)
          .createQueryBuilder('t')
          .where('t.governance_status IN (:...s)', { s: statuses })
          .orderBy('t.submitted_at', 'ASC')
          .getMany(),
      ]);
      return { questions, questionnaires, rules, topics };
    });
  }

  startClinicalReview(
    actor: AuthenticatedUser,
    entityType: GovernanceEntityKind,
    entityId: string,
  ) {
    return this.runScoped(actor, async (manager) => {
      await this.assertClinicalSpecialist(manager, actor);
      const entity = await this.loadForWrite(manager, entityType, entityId);
      if (entity.governance_status !== 'SUBMITTED_FOR_REVIEW') {
        throw new ConflictException('NOT_SUBMITTED_FOR_REVIEW');
      }
      this.assertNotSelfApproval(actor, entity);
      const prev = entity.governance_status;
      entity.governance_status = 'CLINICAL_REVIEW';
      entity.clinical_reviewed_by = actor.user_id;
      const saved = await this.saveEntity(manager, entityType, entity);
      await this.recordEvent(manager, {
        entityType,
        entityId,
        entityKey: this.keyOf(entityType, entity),
        entityVersion: entity.version,
        fromStatus: prev,
        toStatus: 'CLINICAL_REVIEW',
        actor,
        reason: 'clinical_review_started',
      });
      return saved;
    });
  }

  decideClinicalReview(
    actor: AuthenticatedUser,
    entityType: GovernanceEntityKind,
    entityId: string,
    dto: ClinicalReviewDecisionDto,
  ) {
    return this.runScoped(actor, async (manager) => {
      await this.assertClinicalSpecialist(manager, actor);
      const entity = await this.loadForWrite(manager, entityType, entityId);
      if (!REVIEWABLE_STATUSES.includes(entity.governance_status)) {
        throw new ConflictException('INVALID_CLINICAL_REVIEW_STATE');
      }
      if (dto.decision === 'APPROVE') {
        if (!actor.permissions?.includes('intake.clinical.approve')) {
          throw new ForbiddenException('CLINICAL_APPROVE_PERMISSION_REQUIRED');
        }
        this.assertNotSelfApproval(actor, entity);
        if (entityType === 'QUESTIONNAIRE') {
          const items = await manager
            .getRepository(QuestionnaireItem)
            .find({ where: { questionnaire_id: entityId } });
          if (!items.length) {
            throw new BadRequestException('QUESTIONNAIRE_EMPTY');
          }
          for (const item of items) {
            const q = await manager
              .getRepository(ClinicalQuestion)
              .findOne({ where: { question_id: item.question_id } });
            if (
              !q ||
              !['APPROVED', 'PUBLISHED'].includes(q.governance_status)
            ) {
              throw new ConflictException(
                `QUESTION_NOT_APPROVED:${item.question_id}`,
              );
            }
          }
        }
        const prev = entity.governance_status;
        entity.governance_status = 'APPROVED';
        entity.clinical_reviewed_by = actor.user_id;
        entity.clinical_approved_at = new Date();
        entity.review_notes = dto.notes.trim();
        const saved = await this.saveEntity(manager, entityType, entity);
        await this.recordEvent(manager, {
          entityType,
          entityId,
          entityKey: this.keyOf(entityType, entity),
          entityVersion: entity.version,
          fromStatus: prev,
          toStatus: 'APPROVED',
          actor,
          reason: dto.notes.trim(),
        });
        return saved;
      }

      const nextStatus: GovernanceStatus =
        dto.decision === 'CHANGES_REQUESTED' ? 'CHANGES_REQUESTED' : 'REJECTED';
      const prev = entity.governance_status;
      entity.governance_status = nextStatus;
      entity.clinical_reviewed_by = actor.user_id;
      entity.review_notes = dto.notes.trim();
      const saved = await this.saveEntity(manager, entityType, entity);
      await this.recordEvent(manager, {
        entityType,
        entityId,
        entityKey: this.keyOf(entityType, entity),
        entityVersion: entity.version,
        fromStatus: prev,
        toStatus: nextStatus,
        actor,
        reason: dto.notes.trim(),
      });
      return saved;
    });
  }

  publishEntity(
    actor: AuthenticatedUser,
    entityType: GovernanceEntityKind,
    entityId: string,
    dto: PublishGovernanceDto,
  ) {
    return this.runScoped(actor, async (manager) => {
      const entity = await this.loadForWrite(manager, entityType, entityId);
      if (entity.governance_status !== 'APPROVED') {
        throw new ConflictException(
          'CLINICAL_APPROVAL_REQUIRED_BEFORE_PUBLISH',
        );
      }
      this.assertPublisherSeparation(actor, entity);

      if (entityType === 'QUESTIONNAIRE') {
        const items = await manager
          .getRepository(QuestionnaireItem)
          .find({ where: { questionnaire_id: entityId } });
        for (const item of items) {
          const q = await manager
            .getRepository(ClinicalQuestion)
            .findOne({ where: { question_id: item.question_id } });
          if (!q || q.governance_status !== 'PUBLISHED') {
            throw new ConflictException(
              `QUESTION_MUST_BE_PUBLISHED_FIRST:${item.question_id}`,
            );
          }
        }
      }

      const now = new Date();
      // Deprecate any prior PUBLISHED version of the same logical key while keeping active sessions pinned.
      await this.deprecatePriorPublished(
        manager,
        entityType,
        entity,
        actor,
        now,
      );

      const prev = entity.governance_status;
      entity.governance_status = 'PUBLISHED';
      entity.published_by = actor.user_id;
      entity.published_at = now;
      if (entityType === 'TOPIC') {
        const topic = entity as ServiceTopic;
        topic.active = true;
        topic.validation_status = 'validated';
        topic.approval_status = 'product_approved';
      }
      const saved = await this.saveEntity(manager, entityType, entity);
      if (entityType === 'QUESTIONNAIRE') {
        const qn = saved as ClinicalQuestionnaire;
        const versions = await manager
          .getRepository(ClinicalQuestionnaire)
          .find({
            where: { questionnaire_key: qn.questionnaire_key },
            select: ['questionnaire_id'],
          });
        const oldIds = versions
          .map((v) => v.questionnaire_id)
          .filter((id) => id !== qn.questionnaire_id);
        if (oldIds.length > 0) {
          await manager
            .getRepository(ServiceTopic)
            .createQueryBuilder()
            .update()
            .set({ linked_questionnaire_id: qn.questionnaire_id })
            .where('linked_questionnaire_id IN (:...ids)', { ids: oldIds })
            .execute();
        }
      }
      await this.recordEvent(manager, {
        entityType,
        entityId,
        entityKey: this.keyOf(entityType, entity),
        entityVersion: entity.version,
        fromStatus: prev,
        toStatus: 'PUBLISHED',
        actor,
        reason: dto.release_notes ?? 'published_for_production_intake',
      });
      return saved;
    });
  }

  transitionStatus(
    actor: AuthenticatedUser,
    entityType: GovernanceEntityKind,
    entityId: string,
    targetStatus: 'DEPRECATED' | 'SUSPENDED' | 'ARCHIVED',
    dto: StatusReasonDto,
  ) {
    return this.runScoped(actor, async (manager) => {
      const entity = await this.loadForWrite(manager, entityType, entityId);
      const prev = entity.governance_status;
      if (prev === targetStatus) {
        throw new ConflictException('ALREADY_IN_TARGET_STATUS');
      }
      entity.governance_status = targetStatus;
      if (targetStatus === 'DEPRECATED') entity.deprecated_at = new Date();
      if (entityType === 'TOPIC') {
        (entity as ServiceTopic).active = false;
      }
      const saved = await this.saveEntity(manager, entityType, entity);
      await this.recordEvent(manager, {
        entityType,
        entityId,
        entityKey: this.keyOf(entityType, entity),
        entityVersion: entity.version,
        fromStatus: prev,
        toStatus: targetStatus,
        actor,
        reason: dto.reason.trim(),
      });
      return saved;
    });
  }

  listGovernanceEvents(
    actor: AuthenticatedUser,
    entityType?: GovernanceEntityKind,
    entityId?: string,
  ) {
    return this.runScoped(actor, (manager) =>
      manager.getRepository(GovernanceEvent).find({
        where: {
          ...(entityType ? { entity_type: entityType } : {}),
          ...(entityId ? { entity_id: entityId } : {}),
        },
        order: { created_at: 'DESC' },
        take: 200,
      }),
    );
  }

  getGovernanceOverview(actor: AuthenticatedUser) {
    return this.runScoped(actor, async (manager) => {
      const [questions, questionnaires, rules, topics] = await Promise.all([
        manager.getRepository(ClinicalQuestion).find({
          order: { updated_at: 'DESC' },
        }),
        manager.getRepository(ClinicalQuestionnaire).find({
          order: { updated_at: 'DESC' },
        }),
        manager.getRepository(ClinicalRule).find({
          order: { updated_at: 'DESC' },
        }),
        manager.getRepository(ServiceTopic).find({
          order: { updated_at: 'DESC' },
        }),
      ]);

      const toSummaryItem = (
        entity_type: GovernanceEntityKind,
        id: string,
        key: string,
        version: number,
        title_fa: string,
        title_en: string,
        status: string,
        extra: {
          created_by: string | null;
          clinical_reviewed_by: string | null;
          clinical_approved_at: Date | null;
          published_at: Date | null;
          updated_at: Date;
        },
      ) => ({
        entity_type,
        entity_id: id,
        entity_key: key,
        version,
        title_fa,
        title_en,
        governance_status: status,
        ...extra,
      });

      const allItems = [
        ...questions.map((q) =>
          toSummaryItem(
            'QUESTION',
            q.question_id,
            q.question_key,
            q.version,
            q.label_fa,
            q.label_en,
            q.governance_status,
            {
              created_by: q.created_by,
              clinical_reviewed_by: q.clinical_reviewed_by,
              clinical_approved_at: q.clinical_approved_at,
              published_at: q.published_at,
              updated_at: q.updated_at,
            },
          ),
        ),
        ...questionnaires.map((qn) =>
          toSummaryItem(
            'QUESTIONNAIRE',
            qn.questionnaire_id,
            qn.questionnaire_key,
            qn.version,
            qn.title_fa,
            qn.title_en,
            qn.governance_status,
            {
              created_by: qn.created_by,
              clinical_reviewed_by: qn.clinical_reviewed_by,
              clinical_approved_at: qn.clinical_approved_at,
              published_at: qn.published_at,
              updated_at: qn.updated_at,
            },
          ),
        ),
        ...rules.map((r) =>
          toSummaryItem(
            'RULE',
            r.rule_id,
            r.rule_key,
            r.version,
            r.name_fa,
            r.name_en,
            r.governance_status,
            {
              created_by: r.created_by,
              clinical_reviewed_by: r.clinical_reviewed_by,
              clinical_approved_at: r.clinical_approved_at,
              published_at: r.published_at,
              updated_at: r.updated_at,
            },
          ),
        ),
        ...topics.map((t) =>
          toSummaryItem(
            'TOPIC',
            t.topic_id,
            t.key,
            t.version,
            t.name_fa,
            t.name_en ?? t.name_fa,
            t.governance_status,
            {
              created_by: t.created_by,
              clinical_reviewed_by: t.clinical_reviewed_by,
              clinical_approved_at: t.clinical_approved_at,
              published_at: t.published_at,
              updated_at: t.updated_at,
            },
          ),
        ),
      ];

      const pending_review = allItems.filter(
        (i) =>
          i.governance_status === 'SUBMITTED_FOR_REVIEW' ||
          i.governance_status === 'CLINICAL_REVIEW',
      );
      const approved_not_published = allItems.filter(
        (i) => i.governance_status === 'APPROVED',
      );
      const suspended = allItems.filter(
        (i) => i.governance_status === 'SUSPENDED',
      );
      const deprecated = allItems.filter(
        (i) => i.governance_status === 'DEPRECATED',
      );
      const changes_requested = allItems.filter(
        (i) => i.governance_status === 'CHANGES_REQUESTED',
      );
      const archived = allItems.filter(
        (i) => i.governance_status === 'ARCHIVED',
      );
      const published = allItems.filter(
        (i) => i.governance_status === 'PUBLISHED',
      );

      return {
        counts: {
          pending_review: pending_review.length,
          approved_not_published: approved_not_published.length,
          suspended: suspended.length,
          deprecated: deprecated.length,
          changes_requested: changes_requested.length,
          archived: archived.length,
          published: published.length,
        },
        pending_review,
        approved_not_published,
        suspended,
        deprecated,
        changes_requested,
        archived,
      };
    });
  }

  /* ═══════════════════════════════════════════════════════════════════
   * 5. Manageable Country Catalog (Admin PANEL)
   * ═══════════════════════════════════════════════════════════════════ */

  listSupportedCountriesAdmin(actor: AuthenticatedUser) {
    return this.runScoped(actor, (manager) =>
      manager.getRepository(SupportedCountry).find({
        order: { sort_order: 'ASC', name_en: 'ASC' },
      }),
    );
  }

  upsertSupportedCountry(
    actor: AuthenticatedUser,
    codeParam: string,
    dto: UpsertSupportedCountryDto,
  ) {
    const code = (codeParam || dto.country_code).trim().toUpperCase();
    return this.runScoped(actor, async (manager) => {
      const repo = manager.getRepository(SupportedCountry);
      const existing = await repo.findOne({ where: { country_code: code } });
      const saved = await repo.save(
        repo.create({
          ...(existing ?? {}),
          country_code: code,
          name_fa: dto.name_fa.trim(),
          name_en: dto.name_en.trim(),
          dial_code: dto.dial_code ?? existing?.dial_code ?? null,
          service_allowed:
            dto.service_allowed ?? existing?.service_allowed ?? true,
          requires_additional_notice:
            dto.requires_additional_notice ??
            existing?.requires_additional_notice ??
            false,
          notice_fa: dto.notice_fa ?? existing?.notice_fa ?? null,
          notice_en: dto.notice_en ?? existing?.notice_en ?? null,
          sort_order: dto.sort_order ?? existing?.sort_order ?? 100,
          active: dto.active ?? existing?.active ?? true,
          updated_by: actor.user_id,
        }),
      );
      await this.audit.log({
        entityType: 'intake_country',
        entityId: actor.user_id,
        action: 'intake.country.upserted',
        userId: actor.user_id,
        payload: {
          country_code: saved.country_code,
          service_allowed: saved.service_allowed,
          active: saved.active,
        },
        entityManager: manager,
      });
      return saved;
    });
  }

  /* ═══════════════════════════════════════════════════════════════════
   * Helpers
   * ═══════════════════════════════════════════════════════════════════ */

  private async deprecatePriorPublished(
    manager: EntityManager,
    entityType: GovernanceEntityKind,
    target:
      ClinicalQuestion | ClinicalQuestionnaire | ClinicalRule | ServiceTopic,
    actor: AuthenticatedUser,
    now: Date,
  ): Promise<void> {
    if (entityType === 'QUESTION') {
      const q = target as ClinicalQuestion;
      const priors = await manager.getRepository(ClinicalQuestion).find({
        where: { question_key: q.question_key, governance_status: 'PUBLISHED' },
        lock: { mode: 'pessimistic_write' },
      });
      for (const prior of priors) {
        if (prior.question_id === q.question_id) continue;
        prior.governance_status = 'DEPRECATED';
        prior.deprecated_at = now;
        await manager.getRepository(ClinicalQuestion).save(prior);
        await this.recordEvent(manager, {
          entityType: 'QUESTION',
          entityId: prior.question_id,
          entityKey: prior.question_key,
          entityVersion: prior.version,
          fromStatus: 'PUBLISHED',
          toStatus: 'DEPRECATED',
          actor,
          reason: `superseded_by_v${q.version}`,
        });
      }
    } else if (entityType === 'QUESTIONNAIRE') {
      const qn = target as ClinicalQuestionnaire;
      const priors = await manager.getRepository(ClinicalQuestionnaire).find({
        where: {
          questionnaire_key: qn.questionnaire_key,
          governance_status: 'PUBLISHED',
        },
        lock: { mode: 'pessimistic_write' },
      });
      for (const prior of priors) {
        if (prior.questionnaire_id === qn.questionnaire_id) continue;
        prior.governance_status = 'DEPRECATED';
        prior.deprecated_at = now;
        await manager.getRepository(ClinicalQuestionnaire).save(prior);
        await this.recordEvent(manager, {
          entityType: 'QUESTIONNAIRE',
          entityId: prior.questionnaire_id,
          entityKey: prior.questionnaire_key,
          entityVersion: prior.version,
          fromStatus: 'PUBLISHED',
          toStatus: 'DEPRECATED',
          actor,
          reason: `superseded_by_v${qn.version}`,
        });
      }
    } else if (entityType === 'RULE') {
      const r = target as ClinicalRule;
      const priors = await manager.getRepository(ClinicalRule).find({
        where: { rule_key: r.rule_key, governance_status: 'PUBLISHED' },
        lock: { mode: 'pessimistic_write' },
      });
      for (const prior of priors) {
        if (prior.rule_id === r.rule_id) continue;
        prior.governance_status = 'DEPRECATED';
        prior.deprecated_at = now;
        await manager.getRepository(ClinicalRule).save(prior);
      }
    } else {
      const t = target as ServiceTopic;
      const priors = await manager.getRepository(ServiceTopic).find({
        where: { domain: t.domain, key: t.key, active: true },
        lock: { mode: 'pessimistic_write' },
      });
      for (const prior of priors) {
        if (prior.topic_id === t.topic_id) continue;
        prior.active = false;
        if (prior.governance_status === 'PUBLISHED') {
          prior.governance_status = 'DEPRECATED';
          prior.deprecated_at = now;
        }
        await manager.getRepository(ServiceTopic).save(prior);
      }
    }
  }

  private keyOf(
    entityType: GovernanceEntityKind,
    entity:
      ClinicalQuestion | ClinicalQuestionnaire | ClinicalRule | ServiceTopic,
  ): string {
    switch (entityType) {
      case 'QUESTION':
        return (entity as ClinicalQuestion).question_key;
      case 'QUESTIONNAIRE':
        return (entity as ClinicalQuestionnaire).questionnaire_key;
      case 'RULE':
        return (entity as ClinicalRule).rule_key;
      case 'TOPIC':
        return (entity as ServiceTopic).key;
    }
  }

  private async loadForWrite(
    manager: EntityManager,
    entityType: GovernanceEntityKind,
    entityId: string,
  ): Promise<
    ClinicalQuestion | ClinicalQuestionnaire | ClinicalRule | ServiceTopic
  > {
    if (entityType === 'QUESTION') {
      const row = await manager.getRepository(ClinicalQuestion).findOne({
        where: { question_id: entityId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!row) throw new NotFoundException('QUESTION_NOT_FOUND');
      return row;
    }
    if (entityType === 'QUESTIONNAIRE') {
      const row = await manager.getRepository(ClinicalQuestionnaire).findOne({
        where: { questionnaire_id: entityId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!row) throw new NotFoundException('QUESTIONNAIRE_NOT_FOUND');
      return row;
    }
    if (entityType === 'RULE') {
      const row = await manager.getRepository(ClinicalRule).findOne({
        where: { rule_id: entityId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!row) throw new NotFoundException('RULE_NOT_FOUND');
      return row;
    }
    const row = await manager.getRepository(ServiceTopic).findOne({
      where: { topic_id: entityId },
      lock: { mode: 'pessimistic_write' },
    });
    if (!row) throw new NotFoundException('TOPIC_NOT_FOUND');
    return row;
  }

  private saveEntity(
    manager: EntityManager,
    entityType: GovernanceEntityKind,
    entity:
      ClinicalQuestion | ClinicalQuestionnaire | ClinicalRule | ServiceTopic,
  ) {
    if (entityType === 'QUESTION') {
      const q = entity as ClinicalQuestion;
      q.row_version += 1;
      return manager.getRepository(ClinicalQuestion).save(q);
    }
    if (entityType === 'QUESTIONNAIRE') {
      const qn = entity as ClinicalQuestionnaire;
      qn.row_version += 1;
      return manager.getRepository(ClinicalQuestionnaire).save(qn);
    }
    if (entityType === 'RULE') {
      const r = entity as ClinicalRule;
      r.row_version += 1;
      return manager.getRepository(ClinicalRule).save(r);
    }
    return manager.getRepository(ServiceTopic).save(entity as ServiceTopic);
  }
}
