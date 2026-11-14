import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { createHash, randomUUID } from 'crypto';
import { EntityManager } from 'typeorm';

import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { AuditService } from '../../audit/services/audit.service';
import { ClinicalRuleEngineService } from '../../intake/services/clinical-rule-engine.service';
import { RlsContextService } from '../../security/services/rls-context.service';
import {
  CaseTimelineEntry,
  ServiceCase,
} from '../../service-case/entities/service-case.entity';
import type {
  CreateSafetyFollowupDto,
  CreateSafetyIncidentDto,
  CreateSafetyProtocolDto,
  CreateSafetyRuleDto,
  ReportInSessionDeteriorationDto,
  ReportSafetyComplaintDto,
  ResolveSafetyEscalationDto,
  RespondSafetyFollowupDto,
  SafetyGovernanceReviewDecisionDto,
  UpdateSafetyIncidentDto,
  UpdateSafetyPolicyDto,
  UpdateSafetyProtocolDto,
  UpdateSafetyRuleDto,
} from '../dto/safety.dto';
import {
  SafetyAssessment,
  SafetyEscalation,
  SafetyFollowup,
  SafetyGovernanceEvent,
  SafetyIncident,
  SafetyLayerResult,
  SafetyPolicy,
  SafetyProtocol,
  SafetyRule,
} from '../entities/safety.entities';
import {
  PRE_INTAKE_SAFETY_GUIDANCE,
  SAFETY_AI_EXECUTION_MODE,
  SAFETY_DEFAULT_EMERGENCY_NOTICE_EN,
  SAFETY_DEFAULT_EMERGENCY_NOTICE_FA,
  SAFETY_LIFECYCLE_CONTROLS,
} from '../safety.constants';

@Injectable()
export class SafetyGovernanceService {
  constructor(
    private readonly rls: RlsContextService,
    private readonly ruleEngine: ClinicalRuleEngineService,
    private readonly audit: AuditService,
  ) {}

  async getPreIntakeGuidance() {
    const policy = await this.getPublicPolicy();
    return {
      ...PRE_INTAKE_SAFETY_GUIDANCE,
      policy_version: policy?.version ?? 1,
      lifecycle_controls: [...SAFETY_LIFECYCLE_CONTROLS],
      requires_explicit_acknowledgment: true,
    };
  }

  async getPublicPolicy() {
    return this.rls.withService('safety-engine', async (manager) => {
      const row = await manager.getRepository(SafetyPolicy).findOne({
        where: { policy_key: 'global_safety_policy', active: true },
        order: { version: 'DESC' },
      });
      return {
        policy_key: row?.policy_key ?? 'global_safety_policy',
        version: row?.version ?? 1,
        ai_execution_mode: SAFETY_AI_EXECUTION_MODE,
        config: row?.config ?? {},
      };
    });
  }

  async listPolicyHistory(actor: AuthenticatedUser) {
    return this.rls.withActor(async (manager) => {
      return manager.getRepository(SafetyPolicy).find({
        order: { version: 'DESC' },
      });
    }, actor.user_id);
  }

  async updateSafetyPolicy(
    actor: AuthenticatedUser,
    dto: UpdateSafetyPolicyDto,
  ) {
    return this.rls.withActor(async (manager) => {
      const repo = manager.getRepository(SafetyPolicy);
      const current = await repo.findOne({
        where: { policy_key: 'global_safety_policy', active: true },
        order: { version: 'DESC' },
      });
      const latest = await repo.findOne({
        where: { policy_key: 'global_safety_policy' },
        order: { version: 'DESC' },
      });
      const nextVersion = (latest?.version ?? 0) + 1;
      const mergedConfig = {
        ...(current?.config ?? {}),
        ...dto.config,
        // Enforce deterministic-only & Iran-only safeguards cannot enable AI
        ai_execution_mode: SAFETY_AI_EXECUTION_MODE,
      };
      if (current) {
        await repo.update({ policy_id: current.policy_id }, { active: false });
      }
      const saved = await repo.save(
        repo.create({
          policy_key: 'global_safety_policy',
          version: nextVersion,
          active: true,
          config: mergedConfig,
          created_by: actor.user_id,
        }),
      );
      await this.recordGovernanceEvent(manager, {
        entity_type: 'SAFETY_POLICY',
        entity_id: saved.policy_id,
        entity_key: saved.policy_key,
        entity_version: saved.version,
        from_status: current ? `ACTIVE_V${current.version}` : null,
        to_status: `ACTIVE_V${saved.version}`,
        actor,
        reason: 'Policy updated',
      });
      return saved;
    }, actor.user_id);
  }

  // ═══════════════════════════════════════════════════════════════════
  // Safety Protocols Catalog (12 clinical categories, draft templates -> SoD)
  // ═══════════════════════════════════════════════════════════════════

  async listProtocols(actor: AuthenticatedUser, status?: string) {
    return this.rls.withActor(async (manager) => {
      const qb = manager
        .getRepository(SafetyProtocol)
        .createQueryBuilder('p')
        .orderBy('p.scenario_category', 'ASC')
        .addOrderBy('p.version', 'DESC');
      if (status) {
        qb.where('p.governance_status = :status', { status });
      }
      return qb.getMany();
    }, actor.user_id);
  }

  async createProtocolDraft(
    actor: AuthenticatedUser,
    dto: CreateSafetyProtocolDto,
  ) {
    return this.rls.withActor(async (manager) => {
      const repo = manager.getRepository(SafetyProtocol);
      const existing = await repo.findOne({
        where: { protocol_key: dto.protocol_key },
        order: { version: 'DESC' },
      });
      const version = (existing?.version ?? 0) + 1;
      const saved = await repo.save(
        repo.create({
          protocol_key: dto.protocol_key,
          version,
          parent_version_id: existing?.protocol_id ?? null,
          scenario_category: dto.scenario_category,
          title_fa: dto.title_fa,
          title_en: dto.title_en,
          description_fa: dto.description_fa ?? null,
          description_en: dto.description_en ?? null,
          provider_type_scope: dto.provider_type_scope ?? 'both',
          country_scope: (dto.country_scope ?? ['IR']).map((c) =>
            c.toUpperCase(),
          ),
          default_routing_path:
            dto.default_routing_path ?? 'URGENT_CLINICAL_REVIEW',
          escalation_policy: dto.escalation_policy ?? {},
          emergency_notice_fa: dto.emergency_notice_fa ?? null,
          emergency_notice_en: dto.emergency_notice_en ?? null,
          missing_answer_policy:
            dto.missing_answer_policy ?? 'CONSERVATIVE_HOLD',
          governance_blueprint: dto.governance_blueprint ?? {},
          is_template_only: dto.is_template_only ?? false,
          requires_clinical_approval: true,
          governance_status: 'DRAFT',
          change_summary: dto.change_summary ?? '',
          created_by: actor.user_id,
          clinical_source: dto.clinical_source ?? null,
          clinical_approver_name: dto.clinical_approver_name ?? null,
          age_group_scope: dto.age_group_scope ?? [],
          service_type_scope: dto.service_type_scope ?? [],
          related_question_keys: dto.related_question_keys ?? [],
          trigger_definitions: dto.trigger_definitions ?? {},
          required_action: dto.required_action ?? null,
          user_guidance_fa: dto.user_guidance_fa ?? null,
          user_guidance_en: dto.user_guidance_en ?? null,
          human_intervention_policy: dto.human_intervention_policy ?? {},
          handoff_fields: dto.handoff_fields ?? [],
          followup_requirements: dto.followup_requirements ?? {},
          legal_approval_status: dto.legal_approval_status ?? null,
          review_due_at: dto.review_due_at ? new Date(dto.review_due_at) : null,
        }),
      );
      await this.recordGovernanceEvent(manager, {
        entity_type: 'SAFETY_PROTOCOL',
        entity_id: saved.protocol_id,
        entity_key: saved.protocol_key,
        entity_version: saved.version,
        from_status: null,
        to_status: 'DRAFT',
        actor,
        reason: dto.change_summary ?? 'Draft created',
      });
      return saved;
    }, actor.user_id);
  }

  async updateProtocolDraft(
    actor: AuthenticatedUser,
    protocolId: string,
    dto: UpdateSafetyProtocolDto,
  ) {
    return this.rls.withActor(async (manager) => {
      const repo = manager.getRepository(SafetyProtocol);
      const row = await repo.findOne({ where: { protocol_id: protocolId } });
      if (!row) throw new NotFoundException('SAFETY_PROTOCOL_NOT_FOUND');
      if (!['DRAFT', 'CHANGES_REQUESTED'].includes(row.governance_status)) {
        throw new ConflictException('SAFETY_PROTOCOL_NOT_EDITABLE');
      }
      Object.assign(row, {
        ...(dto.title_fa !== undefined ? { title_fa: dto.title_fa } : {}),
        ...(dto.title_en !== undefined ? { title_en: dto.title_en } : {}),
        ...(dto.description_fa !== undefined
          ? { description_fa: dto.description_fa }
          : {}),
        ...(dto.description_en !== undefined
          ? { description_en: dto.description_en }
          : {}),
        ...(dto.provider_type_scope !== undefined
          ? { provider_type_scope: dto.provider_type_scope }
          : {}),
        ...(dto.country_scope !== undefined
          ? {
              country_scope: dto.country_scope.map((c) => c.toUpperCase()),
            }
          : {}),
        ...(dto.default_routing_path !== undefined
          ? { default_routing_path: dto.default_routing_path }
          : {}),
        ...(dto.escalation_policy !== undefined
          ? { escalation_policy: dto.escalation_policy }
          : {}),
        ...(dto.emergency_notice_fa !== undefined
          ? { emergency_notice_fa: dto.emergency_notice_fa }
          : {}),
        ...(dto.emergency_notice_en !== undefined
          ? { emergency_notice_en: dto.emergency_notice_en }
          : {}),
        ...(dto.is_template_only !== undefined
          ? { is_template_only: dto.is_template_only }
          : {}),
        ...(dto.governance_blueprint !== undefined
          ? { governance_blueprint: dto.governance_blueprint }
          : {}),
        ...(dto.change_summary !== undefined
          ? { change_summary: dto.change_summary }
          : {}),
        created_by: row.created_by ?? actor.user_id,
        row_version: row.row_version + 1,
      });
      return repo.save(row);
    }, actor.user_id);
  }

  async submitProtocolForReview(actor: AuthenticatedUser, protocolId: string) {
    return this.rls.withActor(async (manager) => {
      const repo = manager.getRepository(SafetyProtocol);
      const row = await repo.findOne({ where: { protocol_id: protocolId } });
      if (!row) throw new NotFoundException('SAFETY_PROTOCOL_NOT_FOUND');
      if (!['DRAFT', 'CHANGES_REQUESTED'].includes(row.governance_status)) {
        throw new ConflictException('INVALID_PROTOCOL_SUBMIT_STATE');
      }
      if (
        row.is_template_only ||
        row.governance_blueprint?.clinical_authoring_status ===
          'PENDING_CLINICAL_AUTHORING'
      ) {
        throw new BadRequestException(
          'TEMPLATE_ONLY_PROTOCOL_REQUIRES_CLINICAL_COMPLETION',
        );
      }
      const from = row.governance_status;
      row.governance_status = 'SUBMITTED_FOR_REVIEW';
      row.submitted_by = actor.user_id;
      row.submitted_at = new Date();
      row.row_version += 1;
      const saved = await repo.save(row);
      await this.recordGovernanceEvent(manager, {
        entity_type: 'SAFETY_PROTOCOL',
        entity_id: saved.protocol_id,
        entity_key: saved.protocol_key,
        entity_version: saved.version,
        from_status: from,
        to_status: saved.governance_status,
        actor,
        reason: 'Submitted for clinical review',
      });
      return saved;
    }, actor.user_id);
  }

  async claimProtocolReview(actor: AuthenticatedUser, protocolId: string) {
    return this.rls.withActor(async (manager) => {
      const repo = manager.getRepository(SafetyProtocol);
      const row = await repo.findOne({ where: { protocol_id: protocolId } });
      if (!row) throw new NotFoundException('SAFETY_PROTOCOL_NOT_FOUND');
      if (row.governance_status !== 'SUBMITTED_FOR_REVIEW') {
        throw new ConflictException('PROTOCOL_NOT_IN_REVIEW_QUEUE');
      }
      if (
        row.created_by === actor.user_id ||
        row.submitted_by === actor.user_id
      ) {
        throw new ForbiddenException('SELF_APPROVAL_FORBIDDEN');
      }
      row.governance_status = 'CLINICAL_REVIEW';
      row.clinical_reviewed_by = actor.user_id;
      row.row_version += 1;
      const saved = await repo.save(row);
      await this.recordGovernanceEvent(manager, {
        entity_type: 'SAFETY_PROTOCOL',
        entity_id: saved.protocol_id,
        entity_key: saved.protocol_key,
        entity_version: saved.version,
        from_status: 'SUBMITTED_FOR_REVIEW',
        to_status: 'CLINICAL_REVIEW',
        actor,
        reason: 'Claimed clinical review',
      });
      return saved;
    }, actor.user_id);
  }

  async decideProtocolReview(
    actor: AuthenticatedUser,
    protocolId: string,
    dto: SafetyGovernanceReviewDecisionDto,
  ) {
    return this.rls.withActor(async (manager) => {
      const repo = manager.getRepository(SafetyProtocol);
      const row = await repo.findOne({ where: { protocol_id: protocolId } });
      if (!row) throw new NotFoundException('SAFETY_PROTOCOL_NOT_FOUND');
      if (
        !['SUBMITTED_FOR_REVIEW', 'CLINICAL_REVIEW'].includes(
          row.governance_status,
        )
      ) {
        throw new ConflictException('PROTOCOL_NOT_UNDER_REVIEW');
      }
      if (
        row.created_by === actor.user_id ||
        row.submitted_by === actor.user_id
      ) {
        throw new ForbiddenException('SELF_APPROVAL_FORBIDDEN');
      }
      const from = row.governance_status;
      row.clinical_reviewed_by = actor.user_id;
      row.review_notes = dto.notes;
      row.row_version += 1;
      if (dto.decision === 'APPROVE') {
        row.governance_status = 'APPROVED';
        row.clinical_approved_at = new Date();
      } else if (dto.decision === 'CHANGES_REQUESTED') {
        row.governance_status = 'CHANGES_REQUESTED';
      } else {
        row.governance_status = 'REJECTED';
      }
      const saved = await repo.save(row);
      await this.recordGovernanceEvent(manager, {
        entity_type: 'SAFETY_PROTOCOL',
        entity_id: saved.protocol_id,
        entity_key: saved.protocol_key,
        entity_version: saved.version,
        from_status: from,
        to_status: saved.governance_status,
        actor,
        reason: dto.notes,
      });
      return saved;
    }, actor.user_id);
  }

  async publishProtocol(actor: AuthenticatedUser, protocolId: string) {
    return this.rls.withActor(async (manager) => {
      const repo = manager.getRepository(SafetyProtocol);
      const row = await repo.findOne({ where: { protocol_id: protocolId } });
      if (!row) throw new NotFoundException('SAFETY_PROTOCOL_NOT_FOUND');
      if (row.governance_status !== 'APPROVED') {
        throw new ConflictException('PROTOCOL_MUST_BE_APPROVED_BEFORE_PUBLISH');
      }
      if (row.is_template_only) {
        throw new BadRequestException('TEMPLATE_ONLY_CANNOT_BE_PUBLISHED');
      }
      if (row.clinical_reviewed_by === actor.user_id) {
        throw new ForbiddenException(
          'SEPARATION_OF_DUTIES_PUBLISHER_CANNOT_BE_APPROVER',
        );
      }
      const currentPublished = await repo.findOne({
        where: {
          protocol_key: row.protocol_key,
          governance_status: 'PUBLISHED',
        },
      });
      const now = new Date();
      if (currentPublished) {
        currentPublished.governance_status = 'DEPRECATED';
        currentPublished.deprecated_at = now;
        currentPublished.effective_to = now;
        await repo.save(currentPublished);
      }
      row.governance_status = 'PUBLISHED';
      row.published_by = actor.user_id;
      row.published_at = now;
      row.effective_from = now;
      row.row_version += 1;
      const saved = await repo.save(row);
      await this.recordGovernanceEvent(manager, {
        entity_type: 'SAFETY_PROTOCOL',
        entity_id: saved.protocol_id,
        entity_key: saved.protocol_key,
        entity_version: saved.version,
        from_status: 'APPROVED',
        to_status: 'PUBLISHED',
        actor,
        reason: 'Published after clinical approval & SoD verification',
      });
      return saved;
    }, actor.user_id);
  }

  // ═══════════════════════════════════════════════════════════════════
  // Safety Rules Catalog (7-layer deterministic AST rules with SoD)
  // ═══════════════════════════════════════════════════════════════════

  async listRules(actor: AuthenticatedUser, status?: string, layer?: string) {
    return this.rls.withActor(async (manager) => {
      const qb = manager
        .getRepository(SafetyRule)
        .createQueryBuilder('r')
        .orderBy('r.safety_layer', 'ASC')
        .addOrderBy('r.priority', 'ASC')
        .addOrderBy('r.version', 'DESC');
      if (status) qb.andWhere('r.governance_status = :status', { status });
      if (layer) qb.andWhere('r.safety_layer = :layer', { layer });
      return qb.getMany();
    }, actor.user_id);
  }

  async createRuleDraft(actor: AuthenticatedUser, dto: CreateSafetyRuleDto) {
    this.ruleEngine.validateAst(dto.condition_ast);
    return this.rls.withActor(async (manager) => {
      const repo = manager.getRepository(SafetyRule);
      const existing = await repo.findOne({
        where: { rule_key: dto.rule_key },
        order: { version: 'DESC' },
      });
      const version = (existing?.version ?? 0) + 1;
      const saved = await repo.save(
        repo.create({
          rule_key: dto.rule_key,
          version,
          parent_version_id: existing?.rule_id ?? null,
          protocol_id: dto.protocol_id ?? null,
          scenario_category: dto.scenario_category,
          safety_layer: dto.safety_layer,
          rule_category: dto.rule_category,
          provider_type_scope: dto.provider_type_scope ?? 'both',
          country_scope: (dto.country_scope ?? ['IR']).map((c) =>
            c.toUpperCase(),
          ),
          topic_ids: dto.topic_ids ?? [],
          priority: dto.priority ?? 100,
          title_fa: dto.title_fa,
          title_en: dto.title_en,
          rationale: dto.rationale ?? null,
          condition_ast: dto.condition_ast,
          effect_payload: dto.effect_payload ?? {},
          routing_impact: dto.routing_impact ?? 'URGENT_CLINICAL_REVIEW',
          is_template_only: dto.is_template_only ?? false,
          requires_clinical_approval: true,
          governance_status: 'DRAFT',
          change_summary: dto.change_summary ?? '',
          created_by: actor.user_id,
          clinical_source: dto.clinical_source ?? null,
          clinical_approver_name: dto.clinical_approver_name ?? null,
          age_group_scope: dto.age_group_scope ?? [],
          service_type_scope: dto.service_type_scope ?? [],
          required_action: dto.required_action ?? null,
          patient_guidance_fa: dto.patient_guidance_fa ?? null,
          patient_guidance_en: dto.patient_guidance_en ?? null,
          human_intervention_policy: dto.human_intervention_policy ?? {},
          review_due_at: dto.review_due_at ? new Date(dto.review_due_at) : null,
        }),
      );
      await this.recordGovernanceEvent(manager, {
        entity_type: 'SAFETY_RULE',
        entity_id: saved.rule_id,
        entity_key: saved.rule_key,
        entity_version: saved.version,
        from_status: null,
        to_status: 'DRAFT',
        actor,
        reason: dto.change_summary ?? 'Rule draft created',
      });
      return saved;
    }, actor.user_id);
  }

  async updateRuleDraft(
    actor: AuthenticatedUser,
    ruleId: string,
    dto: UpdateSafetyRuleDto,
  ) {
    if (dto.condition_ast !== undefined) {
      this.ruleEngine.validateAst(dto.condition_ast);
    }
    return this.rls.withActor(async (manager) => {
      const repo = manager.getRepository(SafetyRule);
      const row = await repo.findOne({ where: { rule_id: ruleId } });
      if (!row) throw new NotFoundException('SAFETY_RULE_NOT_FOUND');
      if (!['DRAFT', 'CHANGES_REQUESTED'].includes(row.governance_status)) {
        throw new ConflictException('SAFETY_RULE_NOT_EDITABLE');
      }
      Object.assign(row, {
        ...(dto.title_fa !== undefined ? { title_fa: dto.title_fa } : {}),
        ...(dto.title_en !== undefined ? { title_en: dto.title_en } : {}),
        ...(dto.rationale !== undefined ? { rationale: dto.rationale } : {}),
        ...(dto.condition_ast !== undefined
          ? { condition_ast: dto.condition_ast }
          : {}),
        ...(dto.effect_payload !== undefined
          ? { effect_payload: dto.effect_payload }
          : {}),
        ...(dto.routing_impact !== undefined
          ? { routing_impact: dto.routing_impact }
          : {}),
        ...(dto.priority !== undefined ? { priority: dto.priority } : {}),
        ...(dto.is_template_only !== undefined
          ? { is_template_only: dto.is_template_only }
          : {}),
        ...(dto.change_summary !== undefined
          ? { change_summary: dto.change_summary }
          : {}),
        created_by: row.created_by ?? actor.user_id,
        row_version: row.row_version + 1,
      });
      return repo.save(row);
    }, actor.user_id);
  }

  async submitRuleForReview(actor: AuthenticatedUser, ruleId: string) {
    return this.rls.withActor(async (manager) => {
      const repo = manager.getRepository(SafetyRule);
      const row = await repo.findOne({ where: { rule_id: ruleId } });
      if (!row) throw new NotFoundException('SAFETY_RULE_NOT_FOUND');
      if (!['DRAFT', 'CHANGES_REQUESTED'].includes(row.governance_status)) {
        throw new ConflictException('INVALID_RULE_SUBMIT_STATE');
      }
      this.ruleEngine.validateAst(row.condition_ast);
      const from = row.governance_status;
      row.governance_status = 'SUBMITTED_FOR_REVIEW';
      row.submitted_by = actor.user_id;
      row.submitted_at = new Date();
      row.row_version += 1;
      const saved = await repo.save(row);
      await this.recordGovernanceEvent(manager, {
        entity_type: 'SAFETY_RULE',
        entity_id: saved.rule_id,
        entity_key: saved.rule_key,
        entity_version: saved.version,
        from_status: from,
        to_status: 'SUBMITTED_FOR_REVIEW',
        actor,
        reason: 'Rule submitted for clinical review',
      });
      return saved;
    }, actor.user_id);
  }

  async claimRuleReview(actor: AuthenticatedUser, ruleId: string) {
    return this.rls.withActor(async (manager) => {
      const repo = manager.getRepository(SafetyRule);
      const row = await repo.findOne({ where: { rule_id: ruleId } });
      if (!row) throw new NotFoundException('SAFETY_RULE_NOT_FOUND');
      if (row.governance_status !== 'SUBMITTED_FOR_REVIEW') {
        throw new ConflictException('RULE_NOT_IN_REVIEW_QUEUE');
      }
      if (
        row.created_by === actor.user_id ||
        row.submitted_by === actor.user_id
      ) {
        throw new ForbiddenException('SELF_APPROVAL_FORBIDDEN');
      }
      row.governance_status = 'CLINICAL_REVIEW';
      row.clinical_reviewed_by = actor.user_id;
      row.row_version += 1;
      const saved = await repo.save(row);
      await this.recordGovernanceEvent(manager, {
        entity_type: 'SAFETY_RULE',
        entity_id: saved.rule_id,
        entity_key: saved.rule_key,
        entity_version: saved.version,
        from_status: 'SUBMITTED_FOR_REVIEW',
        to_status: 'CLINICAL_REVIEW',
        actor,
        reason: 'Claimed rule review',
      });
      return saved;
    }, actor.user_id);
  }

  async decideRuleReview(
    actor: AuthenticatedUser,
    ruleId: string,
    dto: SafetyGovernanceReviewDecisionDto,
  ) {
    return this.rls.withActor(async (manager) => {
      const repo = manager.getRepository(SafetyRule);
      const row = await repo.findOne({ where: { rule_id: ruleId } });
      if (!row) throw new NotFoundException('SAFETY_RULE_NOT_FOUND');
      if (
        !['SUBMITTED_FOR_REVIEW', 'CLINICAL_REVIEW'].includes(
          row.governance_status,
        )
      ) {
        throw new ConflictException('RULE_NOT_UNDER_REVIEW');
      }
      if (
        row.created_by === actor.user_id ||
        row.submitted_by === actor.user_id
      ) {
        throw new ForbiddenException('SELF_APPROVAL_FORBIDDEN');
      }
      const from = row.governance_status;
      row.clinical_reviewed_by = actor.user_id;
      row.review_notes = dto.notes;
      row.row_version += 1;
      if (dto.decision === 'APPROVE') {
        row.governance_status = 'APPROVED';
        row.clinical_approved_at = new Date();
      } else if (dto.decision === 'CHANGES_REQUESTED') {
        row.governance_status = 'CHANGES_REQUESTED';
      } else {
        row.governance_status = 'REJECTED';
      }
      const saved = await repo.save(row);
      await this.recordGovernanceEvent(manager, {
        entity_type: 'SAFETY_RULE',
        entity_id: saved.rule_id,
        entity_key: saved.rule_key,
        entity_version: saved.version,
        from_status: from,
        to_status: saved.governance_status,
        actor,
        reason: dto.notes,
      });
      return saved;
    }, actor.user_id);
  }

  async publishRule(actor: AuthenticatedUser, ruleId: string) {
    return this.rls.withActor(async (manager) => {
      const repo = manager.getRepository(SafetyRule);
      const row = await repo.findOne({ where: { rule_id: ruleId } });
      if (!row) throw new NotFoundException('SAFETY_RULE_NOT_FOUND');
      if (row.governance_status !== 'APPROVED') {
        throw new ConflictException('RULE_MUST_BE_APPROVED_BEFORE_PUBLISH');
      }
      if (row.is_template_only) {
        throw new BadRequestException('TEMPLATE_ONLY_CANNOT_BE_PUBLISHED');
      }
      if (row.clinical_reviewed_by === actor.user_id) {
        throw new ForbiddenException(
          'SEPARATION_OF_DUTIES_PUBLISHER_CANNOT_BE_APPROVER',
        );
      }
      const currentPublished = await repo.findOne({
        where: { rule_key: row.rule_key, governance_status: 'PUBLISHED' },
      });
      const now = new Date();
      if (currentPublished) {
        currentPublished.governance_status = 'DEPRECATED';
        currentPublished.deprecated_at = now;
        currentPublished.effective_to = now;
        await repo.save(currentPublished);
      }
      row.governance_status = 'PUBLISHED';
      row.published_by = actor.user_id;
      row.published_at = now;
      row.effective_from = now;
      row.row_version += 1;
      const saved = await repo.save(row);
      await this.recordGovernanceEvent(manager, {
        entity_type: 'SAFETY_RULE',
        entity_id: saved.rule_id,
        entity_key: saved.rule_key,
        entity_version: saved.version,
        from_status: 'APPROVED',
        to_status: 'PUBLISHED',
        actor,
        reason: 'Rule published after SoD checks',
      });
      return saved;
    }, actor.user_id);
  }

  async suspendRule(actor: AuthenticatedUser, ruleId: string, reason?: string) {
    return this.rls.withActor(async (manager) => {
      const repo = manager.getRepository(SafetyRule);
      const row = await repo.findOne({ where: { rule_id: ruleId } });
      if (!row) throw new NotFoundException('SAFETY_RULE_NOT_FOUND');
      const from = row.governance_status;
      row.governance_status = 'SUSPENDED';
      row.effective_to = new Date();
      row.row_version += 1;
      const saved = await repo.save(row);
      await this.recordGovernanceEvent(manager, {
        entity_type: 'SAFETY_RULE',
        entity_id: saved.rule_id,
        entity_key: saved.rule_key,
        entity_version: saved.version,
        from_status: from,
        to_status: 'SUSPENDED',
        actor,
        reason: reason ?? 'Suspended by safety governance',
      });
      return saved;
    }, actor.user_id);
  }

  // ── Phase 3 Final Gap Closure: deprecate/archive/validate/overdue ────
  async deprecateProtocol(
    actor: AuthenticatedUser,
    protocolId: string,
    reason?: string,
  ) {
    return this.rls.withActor(async (manager) => {
      const repo = manager.getRepository(SafetyProtocol);
      const row = await repo.findOne({ where: { protocol_id: protocolId } });
      if (!row) throw new NotFoundException('SAFETY_PROTOCOL_NOT_FOUND');
      const from = row.governance_status;
      row.governance_status = 'DEPRECATED';
      row.deprecated_at = new Date();
      row.effective_to = new Date();
      row.row_version += 1;
      const saved = await repo.save(row);
      await this.recordGovernanceEvent(manager, {
        entity_type: 'SAFETY_PROTOCOL',
        entity_id: saved.protocol_id,
        entity_key: saved.protocol_key,
        entity_version: saved.version,
        from_status: from,
        to_status: 'DEPRECATED',
        actor,
        reason: reason ?? 'Deprecated by safety governance',
      });
      return saved;
    }, actor.user_id);
  }

  async archiveProtocol(
    actor: AuthenticatedUser,
    protocolId: string,
    reason?: string,
  ) {
    return this.rls.withActor(async (manager) => {
      const repo = manager.getRepository(SafetyProtocol);
      const row = await repo.findOne({ where: { protocol_id: protocolId } });
      if (!row) throw new NotFoundException('SAFETY_PROTOCOL_NOT_FOUND');
      if (row.governance_status !== 'DEPRECATED') {
        throw new ConflictException(
          'PROTOCOL_MUST_BE_DEPRECATED_BEFORE_ARCHIVE',
        );
      }
      const from = row.governance_status;
      row.governance_status = 'ARCHIVED';
      row.archived_at = new Date();
      row.row_version += 1;
      const saved = await repo.save(row);
      await this.recordGovernanceEvent(manager, {
        entity_type: 'SAFETY_PROTOCOL',
        entity_id: saved.protocol_id,
        entity_key: saved.protocol_key,
        entity_version: saved.version,
        from_status: from,
        to_status: 'ARCHIVED',
        actor,
        reason: reason ?? 'Archived by safety governance',
      });
      return saved;
    }, actor.user_id);
  }

  async deprecateRule(
    actor: AuthenticatedUser,
    ruleId: string,
    reason?: string,
  ) {
    return this.rls.withActor(async (manager) => {
      const repo = manager.getRepository(SafetyRule);
      const row = await repo.findOne({ where: { rule_id: ruleId } });
      if (!row) throw new NotFoundException('SAFETY_RULE_NOT_FOUND');
      const from = row.governance_status;
      row.governance_status = 'DEPRECATED';
      row.deprecated_at = new Date();
      row.effective_to = new Date();
      row.row_version += 1;
      const saved = await repo.save(row);
      await this.recordGovernanceEvent(manager, {
        entity_type: 'SAFETY_RULE',
        entity_id: saved.rule_id,
        entity_key: saved.rule_key,
        entity_version: saved.version,
        from_status: from,
        to_status: 'DEPRECATED',
        actor,
        reason: reason ?? 'Deprecated by safety governance',
      });
      return saved;
    }, actor.user_id);
  }

  async archiveRule(actor: AuthenticatedUser, ruleId: string, reason?: string) {
    return this.rls.withActor(async (manager) => {
      const repo = manager.getRepository(SafetyRule);
      const row = await repo.findOne({ where: { rule_id: ruleId } });
      if (!row) throw new NotFoundException('SAFETY_RULE_NOT_FOUND');
      if (row.governance_status !== 'DEPRECATED') {
        throw new ConflictException('RULE_MUST_BE_DEPRECATED_BEFORE_ARCHIVE');
      }
      const from = row.governance_status;
      row.governance_status = 'ARCHIVED';
      row.archived_at = new Date();
      row.row_version += 1;
      const saved = await repo.save(row);
      await this.recordGovernanceEvent(manager, {
        entity_type: 'SAFETY_RULE',
        entity_id: saved.rule_id,
        entity_key: saved.rule_key,
        entity_version: saved.version,
        from_status: from,
        to_status: 'ARCHIVED',
        actor,
        reason: reason ?? 'Archived by safety governance',
      });
      return saved;
    }, actor.user_id);
  }

  validateRuleAst(conditionAst: Record<string, unknown>) {
    this.ruleEngine.validateAst(conditionAst);
    return {
      valid: true,
      max_depth: 8,
      max_nodes: 64,
      forbidden_operators: ['eval', 'Function', '$eval'],
    };
  }

  validateProtocolBlueprint(
    scenarioCategory: string,
    governanceBlueprint?: Record<string, unknown>,
    relatedQuestionKeys?: string[],
  ) {
    const requiredParts = [
      'required_intake_signals',
      'activation_conditions',
      'patient_guidance',
      'booking_flow_action',
      'human_intervention_policy',
      'allowed_handoff_fields',
      'incident_and_followup_policy',
    ];
    const missing = requiredParts.filter(
      (p) => !(governanceBlueprint && p in governanceBlueprint),
    );
    return {
      scenario_category: scenarioCategory,
      valid: missing.length === 0,
      missing_parts: missing,
      required_parts: requiredParts,
      related_question_keys: relatedQuestionKeys ?? [],
    };
  }

  async listOverdueEscalations(actor: AuthenticatedUser) {
    return this.rls.withActor(async (manager) => {
      return manager
        .getRepository(SafetyEscalation)
        .createQueryBuilder('e')
        .where('e.status IN (:...statuses)', {
          statuses: ['OPEN', 'CLAIMED', 'IN_REVIEW'],
        })
        .andWhere('e.sla_due_at IS NOT NULL')
        .andWhere('e.sla_due_at < :now', { now: new Date() })
        .orderBy('e.sla_due_at', 'ASC')
        .getMany();
    }, actor.user_id);
  }

  async listReviewDueGovernance(actor: AuthenticatedUser) {
    return this.rls.withActor(async (manager) => {
      const protocols = await manager
        .getRepository(SafetyProtocol)
        .createQueryBuilder('p')
        .where('p.review_due_at IS NOT NULL')
        .andWhere('p.review_due_at <= :soon', {
          soon: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        })
        .orderBy('p.review_due_at', 'ASC')
        .getMany();
      const rules = await manager
        .getRepository(SafetyRule)
        .createQueryBuilder('r')
        .where('r.review_due_at IS NOT NULL')
        .andWhere('r.review_due_at <= :soon', {
          soon: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        })
        .orderBy('r.review_due_at', 'ASC')
        .getMany();
      return { protocols, rules };
    }, actor.user_id);
  }

  // ═══════════════════════════════════════════════════════════════════
  // Urgent Clinical Review Queue (`safety_escalations`) & Incidents
  // ═══════════════════════════════════════════════════════════════════

  async listEscalations(actor: AuthenticatedUser, status?: string) {
    return this.rls.withActor(async (manager) => {
      const qb = manager
        .getRepository(SafetyEscalation)
        .createQueryBuilder('e')
        .orderBy('e.created_at', 'DESC');
      if (status) {
        qb.where('e.status = :status', { status });
      }
      return qb.getMany();
    }, actor.user_id);
  }

  async claimEscalation(actor: AuthenticatedUser, escalationId: string) {
    return this.rls.withActor(async (manager) => {
      const repo = manager.getRepository(SafetyEscalation);
      const row = await repo.findOne({
        where: { escalation_id: escalationId },
      });
      if (!row) throw new NotFoundException('SAFETY_ESCALATION_NOT_FOUND');
      if (row.status !== 'OPEN') {
        throw new ConflictException(`ESCALATION_NOT_CLAIMABLE:${row.status}`);
      }
      row.status = 'CLAIMED';
      row.assigned_reviewer_id = actor.user_id;
      row.claimed_at = new Date();
      row.row_version += 1;
      return repo.save(row);
    }, actor.user_id);
  }

  async resolveEscalation(
    actor: AuthenticatedUser,
    escalationId: string,
    dto: ResolveSafetyEscalationDto,
  ) {
    return this.rls.withActor(async (manager) => {
      const repo = manager.getRepository(SafetyEscalation);
      const row = await repo.findOne({
        where: { escalation_id: escalationId },
      });
      if (!row) throw new NotFoundException('SAFETY_ESCALATION_NOT_FOUND');
      if (!['OPEN', 'CLAIMED', 'IN_REVIEW'].includes(row.status)) {
        throw new ConflictException(
          `ESCALATION_ALREADY_RESOLVED:${row.status}`,
        );
      }
      if (
        row.escalation_type === 'EMERGENCY_REDIRECT' &&
        dto.action === 'CLEARED_FOR_MATCHING'
      ) {
        throw new ConflictException(
          'EMERGENCY_REDIRECT_CANNOT_BE_CLEARED_TO_MATCHING',
        );
      }
      row.status = dto.action;
      row.resolved_by = actor.user_id;
      row.resolved_at = new Date();
      row.resolution_action = dto.action;
      row.resolution_notes = dto.notes;
      row.row_version += 1;
      const saved = await repo.save(row);

      // Update linked CareRequest status cleanly when escalated/cleared via matching-engine context
      if (row.care_request_id) {
        const nextReqStatus =
          dto.action === 'CLEARED_FOR_MATCHING'
            ? 'READY_FOR_MATCHING'
            : dto.action === 'ESCALATED_EMERGENCY'
              ? 'EMERGENCY_STOPPED'
              : 'CLOSED_REFERRED';

        if (dto.action === 'CLEARED_FOR_MATCHING') {
          await manager.query(
            `UPDATE safety.safety_assessments
             SET matching_permitted = true
             WHERE assessment_id = $1`,
            [row.assessment_id],
          );
        }

        await this.rls.withService('matching-engine', async (engMgr) => {
          await engMgr.query(
            `UPDATE care_matching.care_requests
             SET status = $2::varchar,
                 safety_routing_path = CASE WHEN $2::varchar = 'EMERGENCY_STOPPED' THEN 'EMERGENCY' ELSE safety_routing_path END,
                 updated_at = now(),
                 version = version + 1
             WHERE care_request_id = $1::uuid`,
            [row.care_request_id, nextReqStatus],
          );

          await engMgr.query(
            `INSERT INTO care_matching.domain_outbox_events (
               outbox_id, event_type, aggregate_type, aggregate_id,
               care_request_id, service_case_id, recipient_user_id,
               dedupe_key, payload, status, available_at
             ) VALUES ($1, 'safety.escalation.resolved', 'safety_escalation', $2, $3, $4, $5, $6, $7::jsonb, 'pending', now())
             ON CONFLICT (dedupe_key) DO NOTHING`,
            [
              randomUUID(),
              saved.escalation_id,
              row.care_request_id,
              row.service_case_id,
              row.owner_user_id,
              `escalation_resolved:${saved.escalation_id}:${dto.action}`,
              JSON.stringify({
                escalation_id: saved.escalation_id,
                action: dto.action,
                next_request_status: nextReqStatus,
              }),
            ],
          );
        });
      }

      await this.audit.log({
        entityManager: manager,
        entityType: 'safety_escalation',
        entityId: saved.escalation_id,
        action: `safety.escalation.${dto.action.toLowerCase()}`,
        userId: actor.user_id,
        payload: {
          care_request_id: row.care_request_id,
          action: dto.action,
        },
      });
      return saved;
    }, actor.user_id);
  }

  async listIncidents(actor: AuthenticatedUser) {
    return this.rls.withActor(async (manager) => {
      return manager.getRepository(SafetyIncident).find({
        order: { created_at: 'DESC' },
      });
    }, actor.user_id);
  }

  async createIncident(actor: AuthenticatedUser, dto: CreateSafetyIncidentDto) {
    return this.rls.withActor(async (manager) => {
      const repo = manager.getRepository(SafetyIncident);
      const code = `SINC-${Date.now().toString(36).toUpperCase()}-${randomUUID().slice(0, 4).toUpperCase()}`;
      return repo.save(
        repo.create({
          incident_code: code,
          incident_type: dto.incident_type ?? 'CLINICAL_SAFETY_SIGNAL',
          escalation_id: dto.escalation_id ?? null,
          assessment_id: dto.assessment_id ?? null,
          care_request_id: dto.care_request_id ?? null,
          service_case_id: dto.service_case_id ?? null,
          scenario_category: dto.scenario_category ?? null,
          severity: dto.severity,
          status: 'OPEN',
          summary_non_phi: dto.summary_non_phi,
          reported_by: actor.user_id,
          reported_role: actor.role,
          timeline: [
            {
              at: new Date().toISOString(),
              actor_user_id: actor.user_id,
              status: 'OPEN',
              note: 'Incident opened',
            },
          ],
        }),
      );
    }, actor.user_id);
  }

  async reportSafetyComplaint(
    actor: AuthenticatedUser,
    dto: ReportSafetyComplaintDto,
  ) {
    return this.rls.withActor(async (manager) => {
      const repo = manager.getRepository(SafetyIncident);
      const code = `SCMP-${Date.now().toString(36).toUpperCase()}-${randomUUID().slice(0, 4).toUpperCase()}`;
      const saved = await repo.save(
        repo.create({
          incident_code: code,
          incident_type: dto.incident_type,
          care_request_id: dto.care_request_id ?? null,
          service_case_id: dto.service_case_id ?? null,
          severity: dto.severity,
          status: 'OPEN',
          summary_non_phi: dto.summary_non_phi,
          reported_by: actor.user_id,
          owner_user_id: actor.user_id,
          reported_role: actor.role,
          timeline: [
            {
              at: new Date().toISOString(),
              actor_user_id: actor.user_id,
              status: 'OPEN',
              note: `Reported as ${dto.incident_type}`,
            },
          ],
        }),
      );
      await this.audit.log({
        entityManager: manager,
        entityType: 'safety_incident',
        entityId: saved.incident_id,
        action: `safety.incident.${dto.incident_type.toLowerCase()}`,
        userId: actor.user_id,
        payload: {
          incident_code: saved.incident_code,
          severity: dto.severity,
        },
      });
      return saved;
    }, actor.user_id);
  }

  // ═══════════════════════════════════════════════════════════════════
  // In-Session Safety: Deterioration Reporting & Emergency Redirect
  // ═══════════════════════════════════════════════════════════════════

  private async verifyServiceCaseParticipant(
    serviceCaseId: string,
    actor: AuthenticatedUser,
  ): Promise<ServiceCase> {
    const sc = await this.rls.withService('pharmacist-ops', (svc) =>
      svc.getRepository(ServiceCase).findOne({
        where: { case_id: serviceCaseId },
      }),
    );
    if (!sc) {
      throw new NotFoundException('SERVICE_CASE_NOT_FOUND');
    }
    const isOps =
      String(actor.role) === 'admin' ||
      String(actor.role) === 'super_admin' ||
      actor.permissions?.includes('safety.operations.manage');
    const isOwner =
      sc.owner_user_id === actor.user_id ||
      sc.patient_user_id === actor.user_id;
    const isProvider = sc.assigned_provider_user_id === actor.user_id;
    if (!isOwner && !isProvider && !isOps) {
      throw new ForbiddenException('SERVICE_CASE_SAFETY_ACCESS_DENIED');
    }
    return sc;
  }

  async reportInSessionDeterioration(
    actor: AuthenticatedUser,
    serviceCaseId: string,
    dto: ReportInSessionDeteriorationDto,
  ) {
    const sc = await this.verifyServiceCaseParticipant(serviceCaseId, actor);
    const isEmergency = dto.severity_level === 'EMERGENCY';
    const routingPath = isEmergency ? 'EMERGENCY' : 'URGENT_CLINICAL_REVIEW';
    const disposition = isEmergency
      ? 'BLOCKED_EMERGENCY'
      : 'HOLD_URGENT_REVIEW';

    const safetyBundle = await this.rls.withService(
      'safety-engine',
      async (manager) => {
        const fingerprint = createHash('sha256')
          .update(
            JSON.stringify({
              serviceCaseId,
              severity_level: dto.severity_level,
              red_flags: dto.red_flags ?? [],
              at: Date.now(),
            }),
          )
          .digest('hex');
        const assessRepo = manager.getRepository(SafetyAssessment);
        const assessment = await assessRepo.save(
          assessRepo.create({
            service_case_id: serviceCaseId,
            owner_user_id: sc.owner_user_id,
            actual_patient_id: sc.actual_patient_id,
            assessment_version: 1,
            trigger_source: 'IN_SESSION_DETERIORATION',
            physical_country_code: sc.physical_country_code || 'IR',
            provider_type_target:
              sc.domain === 'medical_services' ? 'doctor' : 'pharmacist',
            routing_path: routingPath,
            safety_disposition: disposition,
            matching_permitted: false,
            ai_execution_mode: SAFETY_AI_EXECUTION_MODE,
            triggered_flags: (dto.red_flags ?? []).map((flag) => ({
              layer: 'L1_CRITICAL_RED_FLAG',
              code: `IN_SESSION_FLAG:${flag}`,
              severity: isEmergency ? 'CRITICAL' : 'HIGH',
            })),
            status: 'ACTIVE',
            input_fingerprint: fingerprint,
          }),
        );

        const layerRepo = manager.getRepository(SafetyLayerResult);
        await layerRepo.save(
          layerRepo.create({
            assessment_id: assessment.assessment_id,
            layer_code: 'L1_CRITICAL_RED_FLAG',
            layer_order: 1,
            outcome: isEmergency ? 'EMERGENCY_STOP' : 'URGENT_REVIEW',
            matched_rule_keys: [],
            details: {
              trigger: 'IN_SESSION_DETERIORATION',
              reported_by_role: actor.role,
              red_flags: dto.red_flags ?? [],
            },
          }),
        );
        await layerRepo.save(
          layerRepo.create({
            assessment_id: assessment.assessment_id,
            layer_code: 'L7_FINAL_DISPOSITION',
            layer_order: 7,
            outcome: isEmergency ? 'EMERGENCY_STOP' : 'URGENT_REVIEW',
            matched_rule_keys: [],
            details: {
              routing_path: routingPath,
              safety_disposition: disposition,
              matching_permitted: false,
            },
          }),
        );

        const escRepo = manager.getRepository(SafetyEscalation);
        const escalation = await escRepo.save(
          escRepo.create({
            assessment_id: assessment.assessment_id,
            service_case_id: serviceCaseId,
            owner_user_id: sc.owner_user_id,
            escalation_type: 'IN_SESSION_DETERIORATION',
            severity: isEmergency ? 'CRITICAL' : 'HIGH',
            status: isEmergency ? 'ESCALATED_EMERGENCY' : 'OPEN',
            sla_due_at: new Date(Date.now() + 15 * 60_000),
            metadata: {
              reported_by_user_id: actor.user_id,
              reported_by_role: actor.role,
              red_flags: dto.red_flags ?? [],
            },
          }),
        );

        const incRepo = manager.getRepository(SafetyIncident);
        const incident = await incRepo.save(
          incRepo.create({
            incident_code: `SDET-${Date.now().toString(36).toUpperCase()}-${randomUUID().slice(0, 4).toUpperCase()}`,
            incident_type: 'IN_SESSION_DETERIORATION',
            escalation_id: escalation.escalation_id,
            assessment_id: assessment.assessment_id,
            service_case_id: serviceCaseId,
            severity: isEmergency ? 'CRITICAL' : 'HIGH',
            status: 'OPEN',
            summary_non_phi: dto.non_phi_summary,
            reported_by: actor.user_id,
            owner_user_id: sc.owner_user_id,
            reported_role: actor.role,
            timeline: [
              {
                at: new Date().toISOString(),
                actor_user_id: actor.user_id,
                status: 'OPEN',
                note: `In-session ${dto.severity_level} reported`,
              },
            ],
          }),
        );

        await this.audit.log({
          entityManager: manager,
          entityType: 'service_case_safety',
          entityId: serviceCaseId,
          action: 'safety.in_session.deterioration_reported',
          userId: actor.user_id,
          payload: {
            assessment_id: assessment.assessment_id,
            escalation_id: escalation.escalation_id,
            incident_id: incident.incident_id,
            severity_level: dto.severity_level,
          },
        });

        await manager.query(
          `INSERT INTO care_matching.domain_outbox_events (
             outbox_id, event_type, aggregate_type, aggregate_id,
             service_case_id, recipient_user_id,
             dedupe_key, payload, status, available_at
           ) VALUES ($1, 'safety.in_session.deterioration', 'safety_escalation', $2, $3, $4, $5, $6::jsonb, 'pending', now())
           ON CONFLICT (dedupe_key) DO NOTHING`,
          [
            randomUUID(),
            escalation.escalation_id,
            serviceCaseId,
            sc.owner_user_id,
            `in_session_det:${assessment.assessment_id}`,
            JSON.stringify({
              service_case_id: serviceCaseId,
              assessment_id: assessment.assessment_id,
              escalation_id: escalation.escalation_id,
              incident_id: incident.incident_id,
              severity_level: dto.severity_level,
            }),
          ],
        );

        return { assessment, escalation, incident };
      },
    );

    // Record timeline entry (and update safety_disposition snapshot) on canonical ServiceCase
    await this.rls.withService('pharmacist-ops', async (svcMgr) => {
      await svcMgr.getRepository(CaseTimelineEntry).save(
        svcMgr.getRepository(CaseTimelineEntry).create({
          case_id: serviceCaseId,
          actor_user_id: actor.user_id,
          event_type: 'case.safety_deterioration_reported',
          from_status: sc.status,
          to_status: sc.status,
          metadata: {
            assessment_id: safetyBundle.assessment.assessment_id,
            escalation_id: safetyBundle.escalation.escalation_id,
            incident_id: safetyBundle.incident.incident_id,
            severity_level: dto.severity_level,
          },
        }),
      );
    });

    return {
      ...safetyBundle,
      emergency_notice_fa: isEmergency
        ? SAFETY_DEFAULT_EMERGENCY_NOTICE_FA
        : null,
      emergency_notice_en: isEmergency
        ? SAFETY_DEFAULT_EMERGENCY_NOTICE_EN
        : null,
    };
  }

  // ═══════════════════════════════════════════════════════════════════
  // Post-Consultation Safety Follow-ups (`safety.safety_followups`)
  // ═══════════════════════════════════════════════════════════════════

  async createFollowup(
    actor: AuthenticatedUser,
    serviceCaseId: string,
    dto: CreateSafetyFollowupDto,
  ) {
    const sc = await this.verifyServiceCaseParticipant(serviceCaseId, actor);
    const isOps =
      String(actor.role) === 'admin' ||
      String(actor.role) === 'super_admin' ||
      actor.permissions?.includes('safety.operations.manage');
    if (sc.assigned_provider_user_id !== actor.user_id && !isOps) {
      throw new ForbiddenException(
        'ONLY_ASSIGNED_PROVIDER_OR_SAFETY_OPS_CAN_CREATE_FOLLOWUP',
      );
    }
    return this.rls.withActor(async (manager) => {
      const repo = manager.getRepository(SafetyFollowup);
      const saved = await repo.save(
        repo.create({
          service_case_id: serviceCaseId,
          owner_user_id: sc.owner_user_id,
          provider_user_id: sc.assigned_provider_user_id,
          followup_type: dto.followup_type ?? 'POST_CONSULTATION_GUIDANCE',
          warning_signs_fa: dto.warning_signs_fa,
          warning_signs_en: dto.warning_signs_en ?? null,
          action_plan_fa: dto.action_plan_fa,
          due_at: dto.due_at ? new Date(dto.due_at) : null,
          status: 'SCHEDULED',
          created_by: actor.user_id,
        }),
      );
      await this.audit.log({
        entityManager: manager,
        entityType: 'safety_followup',
        entityId: saved.followup_id,
        action: 'safety.followup.created',
        userId: actor.user_id,
        payload: { service_case_id: serviceCaseId },
      });
      return saved;
    }, actor.user_id);
  }

  async listFollowupsForSession(
    actor: AuthenticatedUser,
    serviceCaseId: string,
  ) {
    await this.verifyServiceCaseParticipant(serviceCaseId, actor);
    return this.rls.withActor(async (manager) => {
      return manager.getRepository(SafetyFollowup).find({
        where: { service_case_id: serviceCaseId },
        order: { created_at: 'DESC' },
      });
    }, actor.user_id);
  }

  async listOperationalFollowups(actor: AuthenticatedUser) {
    return this.rls.withActor(async (manager) => {
      return manager.getRepository(SafetyFollowup).find({
        order: { created_at: 'DESC' },
        take: 100,
      });
    }, actor.user_id);
  }

  async respondToFollowup(
    actor: AuthenticatedUser,
    followupId: string,
    dto: RespondSafetyFollowupDto,
  ) {
    return this.rls.withActor(async (manager) => {
      const repo = manager.getRepository(SafetyFollowup);
      const row = await repo.findOne({ where: { followup_id: followupId } });
      if (!row) throw new NotFoundException('SAFETY_FOLLOWUP_NOT_FOUND');
      if (row.owner_user_id !== actor.user_id) {
        throw new ForbiddenException('ONLY_PATIENT_OWNER_CAN_RESPOND');
      }
      const now = new Date();
      row.patient_notes = dto.notes ?? row.patient_notes;

      if (dto.action === 'ACKNOWLEDGE') {
        row.status = 'ACKNOWLEDGED_BY_PATIENT';
        row.acknowledged_at = now;
        return { followup: await repo.save(row), escalation: null };
      }
      if (dto.action === 'COMPLETE') {
        row.status = 'COMPLETED';
        row.completed_at = now;
        return { followup: await repo.save(row), escalation: null };
      }

      // REPORT_DETERIORATION: Escalate post-consultation alert conservatively
      row.status = 'ESCALATED_DETERIORATION';
      row.patient_reported_deterioration = true;
      const savedFollowup = await repo.save(row);

      const postBundle = await this.rls.withService(
        'safety-engine',
        async (svcMgr) => {
          const fingerprint = createHash('sha256')
            .update(`followup:${followupId}:${now.toISOString()}`)
            .digest('hex');
          const assessRepo = svcMgr.getRepository(SafetyAssessment);
          const assessment = await assessRepo.save(
            assessRepo.create({
              service_case_id: row.service_case_id,
              care_request_id: row.care_request_id,
              owner_user_id: row.owner_user_id,
              assessment_version: 1,
              trigger_source: 'POST_CONSULTATION_ALERT',
              physical_country_code: 'IR',
              routing_path: 'URGENT_CLINICAL_REVIEW',
              safety_disposition: 'HOLD_URGENT_REVIEW',
              matching_permitted: false,
              ai_execution_mode: SAFETY_AI_EXECUTION_MODE,
              status: 'ACTIVE',
              input_fingerprint: fingerprint,
            }),
          );
          const escRepo = svcMgr.getRepository(SafetyEscalation);
          const escalation = await escRepo.save(
            escRepo.create({
              assessment_id: assessment.assessment_id,
              service_case_id: row.service_case_id,
              care_request_id: row.care_request_id,
              owner_user_id: row.owner_user_id,
              escalation_type: 'POST_CONSULTATION_ALERT',
              severity: 'HIGH',
              status: 'OPEN',
              sla_due_at: new Date(now.getTime() + 30 * 60_000),
              metadata: { followup_id: followupId, notes: dto.notes ?? '' },
            }),
          );
          const incRepo = svcMgr.getRepository(SafetyIncident);
          const incident = await incRepo.save(
            incRepo.create({
              incident_code: `SPST-${Date.now().toString(36).toUpperCase()}-${randomUUID().slice(0, 4).toUpperCase()}`,
              incident_type: 'POST_CONSULTATION_ALERT',
              escalation_id: escalation.escalation_id,
              assessment_id: assessment.assessment_id,
              service_case_id: row.service_case_id,
              care_request_id: row.care_request_id,
              severity: 'HIGH',
              status: 'OPEN',
              summary_non_phi:
                dto.notes || 'Post-consultation safety deterioration reported',
              reported_by: actor.user_id,
              owner_user_id: row.owner_user_id,
              reported_role: actor.role,
              timeline: [
                {
                  at: now.toISOString(),
                  actor_user_id: actor.user_id,
                  status: 'OPEN',
                  note: 'Post-consultation deterioration alert raised by patient',
                },
              ],
            }),
          );
          return { assessment, escalation, incident };
        },
      );

      return {
        followup: savedFollowup,
        ...postBundle,
        emergency_notice_fa: SAFETY_DEFAULT_EMERGENCY_NOTICE_FA,
      };
    }, actor.user_id);
  }

  async updateIncident(
    actor: AuthenticatedUser,
    incidentId: string,
    dto: UpdateSafetyIncidentDto,
  ) {
    return this.rls.withActor(async (manager) => {
      const repo = manager.getRepository(SafetyIncident);
      const row = await repo.findOne({ where: { incident_id: incidentId } });
      if (!row) throw new NotFoundException('SAFETY_INCIDENT_NOT_FOUND');
      row.status = dto.status;
      if (dto.status === 'CLOSED') {
        row.closed_by = actor.user_id;
        row.closed_at = new Date();
        row.closure_notes = dto.notes ?? null;
      }
      row.timeline = [
        ...(Array.isArray(row.timeline) ? row.timeline : []),
        {
          at: new Date().toISOString(),
          actor_user_id: actor.user_id,
          status: dto.status,
          note: dto.notes ?? '',
        },
      ];
      return repo.save(row);
    }, actor.user_id);
  }

  async listGovernanceEvents(actor: AuthenticatedUser) {
    return this.rls.withActor(async (manager) => {
      return manager.getRepository(SafetyGovernanceEvent).find({
        order: { created_at: 'DESC' },
        take: 100,
      });
    }, actor.user_id);
  }

  private async recordGovernanceEvent(
    manager: EntityManager,
    params: {
      entity_type: 'SAFETY_RULE' | 'SAFETY_PROTOCOL' | 'SAFETY_POLICY';
      entity_id: string;
      entity_key: string;
      entity_version: number;
      from_status: string | null;
      to_status: string;
      actor: AuthenticatedUser;
      reason: string;
    },
  ) {
    const repo = manager.getRepository(SafetyGovernanceEvent);
    await repo.save(
      repo.create({
        entity_type: params.entity_type,
        entity_id: params.entity_id,
        entity_key: params.entity_key,
        entity_version: params.entity_version,
        from_status: params.from_status,
        to_status: params.to_status,
        actor_user_id: params.actor.user_id,
        actor_role: params.actor.role,
        reason: params.reason,
      }),
    );
  }
}
