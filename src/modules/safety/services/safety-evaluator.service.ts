import {
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createHash, randomUUID } from 'crypto';
import { EntityManager } from 'typeorm';

import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { AuditService } from '../../audit/services/audit.service';
import { DataSharingGrant } from '../../data-sharing/entities/data-sharing.entities';
import {
  IntakeAnswer,
  IntakeSession,
  SupportedCountry,
} from '../../intake/entities/intake.entities';
import type { AnswerStatus } from '../../intake/intake.constants';
import {
  ClinicalRuleEngineService,
  type AnswerSnapshotValue,
} from '../../intake/services/clinical-rule-engine.service';
import { EncryptionService } from '../../security/services/encryption.service';
import { RlsContextService } from '../../security/services/rls-context.service';
import { ServiceTopic } from '../../service-case/entities/service-catalog.entity';
import type {
  EvaluateSafetyDto,
  SafetyAnswerSignalDto,
} from '../dto/safety.dto';
import {
  SafetyAssessment,
  SafetyEscalation,
  SafetyLayerResult,
  SafetyPolicy,
  SafetyRule,
} from '../entities/safety.entities';
import {
  SAFETY_AI_EXECUTION_MODE,
  SAFETY_DEFAULT_EMERGENCY_NOTICE_EN,
  SAFETY_DEFAULT_EMERGENCY_NOTICE_FA,
  type SafetyDisposition,
  type SafetyLayerCode,
  type SafetyLayerOutcome,
  type SafetyRoutingPath,
} from '../safety.constants';

export interface SafetyEvaluationInput {
  care_request_id?: string | null;
  intake_session_id?: string | null;
  service_case_id?: string | null;
  topic_id?: string | null;
  physical_country_code: string;
  provider_type_target?: string | null;
  service_modality?: string | null;
  urgency_declared?: string | null;
  emergency_red_flags?: string[];
  answers?: SafetyAnswerSignalDto[];
  medication_context_requested?: boolean;
  health_record_context_requested?: boolean;
  trigger_source?: string;
}

export interface SafetyEvaluationBundle {
  assessment: SafetyAssessment;
  layers: SafetyLayerResult[];
  escalation: SafetyEscalation | null;
  emergency_notice_fa: string | null;
  emergency_notice_en: string | null;
}

@Injectable()
export class SafetyEvaluatorService {
  constructor(
    private readonly rls: RlsContextService,
    private readonly ruleEngine: ClinicalRuleEngineService,
    private readonly encryption: EncryptionService,
    private readonly audit: AuditService,
  ) {}

  async evaluateStandalone(
    actor: AuthenticatedUser,
    dto: EvaluateSafetyDto,
  ): Promise<SafetyEvaluationBundle> {
    return this.rls.withActor(async (manager) => {
      return this.evaluateWithinTransaction(manager, actor, {
        care_request_id: dto.care_request_id ?? null,
        intake_session_id: dto.intake_session_id ?? null,
        topic_id: dto.topic_id ?? null,
        physical_country_code: dto.physical_country_code,
        provider_type_target: dto.provider_type_target ?? null,
        service_modality: dto.service_modality ?? null,
        urgency_declared: dto.urgency_declared ?? 'routine',
        emergency_red_flags: dto.emergency_red_flags ?? [],
        answers: dto.answers ?? [],
        medication_context_requested: dto.medication_context_requested ?? false,
        health_record_context_requested:
          dto.health_record_context_requested ?? false,
        trigger_source: dto.trigger_source ?? 'WIZARD_COMPATIBILITY',
      });
    }, actor.user_id);
  }

  async getAssessment(actor: AuthenticatedUser, assessmentId: string) {
    return this.rls.withActor(async (manager) => {
      const assessment = await manager
        .getRepository(SafetyAssessment)
        .findOne({ where: { assessment_id: assessmentId } });
      if (!assessment) {
        throw new NotFoundException('SAFETY_ASSESSMENT_NOT_FOUND');
      }
      const layers = await manager.getRepository(SafetyLayerResult).find({
        where: { assessment_id: assessmentId },
        order: { layer_order: 'ASC' },
      });
      const escalation = await manager.getRepository(SafetyEscalation).findOne({
        where: { assessment_id: assessmentId },
        order: { created_at: 'DESC' },
      });
      return {
        assessment,
        layers,
        escalation,
      };
    }, actor.user_id);
  }

  /**
   * Core deterministic 7-layer Safety Evaluation executed INSIDE an active RLS
   * transaction so CareRequest/Intake/Safety mutations commit atomically.
   */
  async evaluateWithinTransaction(
    manager: EntityManager,
    actor: AuthenticatedUser,
    input: SafetyEvaluationInput,
  ): Promise<SafetyEvaluationBundle> {
    const countryCode = input.physical_country_code.trim().toUpperCase();
    const policyRow = await manager.getRepository(SafetyPolicy).findOne({
      where: { policy_key: 'global_safety_policy', active: true },
      order: { version: 'DESC' },
    });
    if (!policyRow) {
      throw new ServiceUnavailableException('SAFETY_POLICY_NOT_CONFIGURED');
    }
    const policyCfg = policyRow.config;
    const activeJurisdictions = Array.isArray(policyCfg.active_jurisdictions)
      ? (policyCfg.active_jurisdictions as string[]).map((c) => c.toUpperCase())
      : ['IR'];
    const crossBorderEnabled = Boolean(policyCfg.cross_border_enabled);
    const activeProviderCategories = Array.isArray(
      policyCfg.active_provider_categories,
    )
      ? (policyCfg.active_provider_categories as string[])
      : ['doctor', 'pharmacist'];

    // Load optional IntakeSession + decrypted answers + pinned schema safety_critical tags
    let intakeSession: IntakeSession | null = null;
    let actualPatientId: string | null = null;
    const answersByKey = new Map<string, AnswerSnapshotValue>();
    const safetyCriticalKeys = new Set<string>();
    const requiredKeys = new Set<string>();

    if (input.intake_session_id) {
      const intakeBundle = await this.rls.withActor(async (actorMgr) => {
        const s = await actorMgr.getRepository(IntakeSession).findOne({
          where: { session_id: input.intake_session_id! },
        });
        if (!s) return null;
        const dbAnswers = await actorMgr.getRepository(IntakeAnswer).find({
          where: { session_id: s.session_id },
        });
        return { session: s, dbAnswers };
      }, actor.user_id);

      if (!intakeBundle) {
        throw new NotFoundException('INTAKE_SESSION_NOT_FOUND');
      }
      intakeSession = intakeBundle.session;
      actualPatientId = intakeSession.actual_patient_id;
      const schemaSnapshot = intakeSession.pinned_schema_snapshot as {
        items?: Array<{
          question_id: string;
          question_key: string;
          required?: boolean;
          safety_critical?: boolean;
        }>;
      };
      const items = Array.isArray(schemaSnapshot?.items)
        ? schemaSnapshot.items
        : [];
      const keyById = new Map<string, string>();
      for (const item of items) {
        keyById.set(item.question_id, item.question_key);
        if (item.safety_critical) safetyCriticalKeys.add(item.question_key);
        if (item.required) requiredKeys.add(item.question_key);
      }
      for (const ans of intakeBundle.dbAnswers) {
        const key = keyById.get(ans.question_id) ?? ans.question_key;
        let decryptedVal: unknown = undefined;
        if (ans.answer_status === 'ANSWERED' && ans.value_encrypted) {
          try {
            decryptedVal = JSON.parse(
              this.encryption.decrypt(ans.value_encrypted),
            );
          } catch {
            decryptedVal = undefined;
          }
        }
        answersByKey.set(key, {
          answer_status: ans.answer_status,
          value: decryptedVal,
        });
      }
    }

    // Merge / override with explicit API answer signals
    for (const signal of input.answers ?? []) {
      const normalizedStatus: AnswerStatus =
        signal.answer_status === 'DECLINED_TO_ANSWER'
          ? 'DECLINED'
          : signal.answer_status;
      answersByKey.set(signal.question_key, {
        answer_status: normalizedStatus,
        value: signal.value,
      });
      if (signal.safety_critical) safetyCriticalKeys.add(signal.question_key);
      if (signal.required) requiredKeys.add(signal.question_key);
    }

    const topicId = input.topic_id ?? intakeSession?.topic_id ?? null;
    const topic = topicId
      ? await manager
          .getRepository(ServiceTopic)
          .findOne({ where: { topic_id: topicId } })
      : null;

    const countryRow = await this.rls.withActor(
      (actorMgr) =>
        actorMgr
          .getRepository(SupportedCountry)
          .findOne({ where: { country_code: countryCode } }),
      actor.user_id,
    );

    // Load PUBLISHED rules applicable to this scope (never DRAFT/template_only)
    const now = new Date();
    const publishedRules = await manager.getRepository(SafetyRule).find({
      where: { governance_status: 'PUBLISHED', is_template_only: false },
      order: { priority: 'ASC', created_at: 'ASC' },
    });
    const scopedRules = publishedRules.filter((r) => {
      if (r.effective_from && r.effective_from.getTime() > now.getTime()) {
        return false;
      }
      if (r.effective_to && r.effective_to.getTime() <= now.getTime()) {
        return false;
      }
      const cScope = Array.isArray(r.country_scope)
        ? r.country_scope.map((c) => c.toUpperCase())
        : ['IR'];
      if (cScope.length > 0 && !cScope.includes(countryCode)) return false;
      const pTarget = input.provider_type_target ?? 'any_eligible';
      if (
        r.provider_type_scope !== 'both' &&
        pTarget !== 'any_eligible' &&
        r.provider_type_scope !== pTarget
      ) {
        return false;
      }
      if (
        topicId &&
        Array.isArray(r.topic_ids) &&
        r.topic_ids.length > 0 &&
        !r.topic_ids.includes(topicId)
      ) {
        return false;
      }
      return true;
    });

    const evalContext: Record<string, unknown> = {
      physical_country_code: countryCode,
      provider_type_target: input.provider_type_target ?? 'any_eligible',
      service_modality: input.service_modality ?? 'text_consultation',
      urgency_declared: input.urgency_declared ?? 'routine',
      topic_key: topic?.key ?? null,
      topic_domain: topic?.domain ?? null,
    };

    const triggeredFlags: Array<Record<string, unknown>> = [];
    const conservativeGaps: Array<Record<string, unknown>> = [];
    let emergencyNoticeFa: string | null = null;
    let emergencyNoticeEn: string | null = null;

    // Helper to evaluate AST rules assigned to a layer
    const evaluateLayerRules = (layer: SafetyLayerCode) => {
      const matched: SafetyRule[] = [];
      for (const r of scopedRules.filter((x) => x.safety_layer === layer)) {
        try {
          if (
            this.ruleEngine.evaluateAst(
              r.condition_ast,
              answersByKey,
              evalContext,
            )
          ) {
            matched.push(r);
          }
        } catch {
          // Fail-closed rule evaluation: log flag and treat defensively
          triggeredFlags.push({
            rule_key: r.rule_key,
            layer,
            severity: 'HIGH',
            code: 'RULE_EVALUATION_DEFENSIVE_TRIGGER',
          });
        }
      }
      return matched;
    };

    // ──────────────────────────────────────────────────────────────────
    // LAYER 1: Critical Red Flags & Immediate Emergency Triggers
    // ──────────────────────────────────────────────────────────────────
    const redFlags = (input.emergency_red_flags ?? []).filter(
      (f) => typeof f === 'string' && f.trim().length > 0,
    );
    const l1Matched = evaluateLayerRules('L1_CRITICAL_RED_FLAG');
    const l1EmergencyByRule = l1Matched.some(
      (r) => r.routing_impact === 'EMERGENCY',
    );
    const l1UrgentByRule = l1Matched.some(
      (r) => r.routing_impact === 'URGENT_CLINICAL_REVIEW',
    );
    const l1Emergency =
      redFlags.length > 0 ||
      input.urgency_declared === 'emergency_flagged' ||
      l1EmergencyByRule ||
      Boolean(
        intakeSession?.safety_evaluation &&
        (
          intakeSession.safety_evaluation as {
            emergency_redirect?: { triggered?: boolean };
          }
        ).emergency_redirect?.triggered,
      );

    if (l1Emergency) {
      emergencyNoticeFa =
        typeof topic?.safety_rule_config?.emergency_notice_fa === 'string'
          ? topic.safety_rule_config.emergency_notice_fa
          : SAFETY_DEFAULT_EMERGENCY_NOTICE_FA;
      emergencyNoticeEn =
        typeof topic?.safety_rule_config?.emergency_notice_en === 'string'
          ? topic.safety_rule_config.emergency_notice_en
          : SAFETY_DEFAULT_EMERGENCY_NOTICE_EN;
      for (const rf of redFlags) {
        triggeredFlags.push({
          layer: 'L1_CRITICAL_RED_FLAG',
          code: `RED_FLAG:${rf}`,
          severity: 'CRITICAL',
        });
      }
    }
    for (const r of l1Matched) {
      triggeredFlags.push({
        layer: 'L1_CRITICAL_RED_FLAG',
        rule_key: r.rule_key,
        scenario_category: r.scenario_category,
        routing_impact: r.routing_impact,
      });
    }
    const l1Outcome: SafetyLayerOutcome = l1Emergency
      ? 'EMERGENCY_STOP'
      : l1UrgentByRule
        ? 'URGENT_REVIEW'
        : l1Matched.length > 0
          ? 'WARNING_FLAG'
          : 'PASS';

    // ──────────────────────────────────────────────────────────────────
    // LAYER 2: Clinical Scope, Provider Category & Jurisdiction Gate (Iran Only)
    // ──────────────────────────────────────────────────────────────────
    const l2Matched = evaluateLayerRules('L2_SCOPE_JURISDICTION');
    const l2Reasons: string[] = [];
    let l2BlockedScope = false;

    const jurisdictionAllowed =
      Boolean(countryRow?.active) &&
      (countryRow?.phase3_jurisdiction_active === true ||
        activeJurisdictions.includes(countryCode)) &&
      (crossBorderEnabled || countryCode === 'IR');

    if (!jurisdictionAllowed || !activeJurisdictions.includes(countryCode)) {
      l2BlockedScope = true;
      l2Reasons.push('JURISDICTION_NOT_ENABLED_IN_PHASE3');
    }
    if (
      input.provider_type_target &&
      input.provider_type_target !== 'any_eligible' &&
      !activeProviderCategories.includes(input.provider_type_target)
    ) {
      l2BlockedScope = true;
      l2Reasons.push('PROVIDER_CATEGORY_NOT_ENABLED');
    }
    if (topic?.out_of_scope) {
      l2BlockedScope = true;
      l2Reasons.push('TOPIC_OUT_OF_TELEMEDICINE_SCOPE');
    }
    if (input.service_modality === 'in_person') {
      l2Reasons.push('IN_PERSON_MODALITY_REQUIRES_EXTERNAL_REFERRAL');
    }
    for (const r of l2Matched) {
      triggeredFlags.push({
        layer: 'L2_SCOPE_JURISDICTION',
        rule_key: r.rule_key,
        routing_impact: r.routing_impact,
      });
      if (r.routing_impact === 'EMERGENCY') l2BlockedScope = true;
    }
    const l2Outcome: SafetyLayerOutcome = l2BlockedScope
      ? 'BLOCKED_SCOPE'
      : l2Matched.some((r) => r.routing_impact === 'URGENT_CLINICAL_REVIEW') ||
          input.service_modality === 'in_person'
        ? 'URGENT_REVIEW'
        : l2Matched.length > 0
          ? 'WARNING_FLAG'
          : 'PASS';

    // ──────────────────────────────────────────────────────────────────
    // LAYER 3: Published Clinical Safety Rules & Protocol Guardrails
    // ──────────────────────────────────────────────────────────────────
    const l3Matched = evaluateLayerRules('L3_CLINICAL_PROTOCOL');
    for (const r of l3Matched) {
      triggeredFlags.push({
        layer: 'L3_CLINICAL_PROTOCOL',
        rule_key: r.rule_key,
        scenario_category: r.scenario_category,
        routing_impact: r.routing_impact,
      });
    }
    const l3Outcome: SafetyLayerOutcome = l3Matched.some(
      (r) => r.routing_impact === 'EMERGENCY',
    )
      ? 'EMERGENCY_STOP'
      : l3Matched.some((r) => r.routing_impact === 'URGENT_CLINICAL_REVIEW')
        ? 'URGENT_REVIEW'
        : l3Matched.length > 0
          ? 'WARNING_FLAG'
          : 'PASS';

    // ──────────────────────────────────────────────────────────────────
    // LAYER 4: Missing / Unknown / Declined / Invalidated / Contradictory Data
    // ──────────────────────────────────────────────────────────────────
    const l4Matched = evaluateLayerRules('L4_MISSING_CONTRADICTORY');
    let hasInvalidated = false;
    let hasRequiredMissing = false;
    let hasConservativeUnknownOrDeclined = false;

    for (const [qKey, ans] of answersByKey.entries()) {
      const isCritical = safetyCriticalKeys.has(qKey);
      const isReq = requiredKeys.has(qKey);
      if (ans.answer_status === 'INVALIDATED') {
        hasInvalidated = true;
        conservativeGaps.push({
          question_key: qKey,
          answer_status: ans.answer_status,
          action: 'BLOCK_UNTIL_RECONFIRMED',
        });
      } else if (
        ans.answer_status === 'NOT_ANSWERED' &&
        (isCritical || isReq)
      ) {
        hasRequiredMissing = true;
        conservativeGaps.push({
          question_key: qKey,
          answer_status: ans.answer_status,
          action: isCritical ? 'URGENT_CLINICAL_REVIEW' : 'REQUIRE_ANSWER',
        });
      } else if (
        (ans.answer_status === 'UNKNOWN' || ans.answer_status === 'DECLINED') &&
        isCritical
      ) {
        hasConservativeUnknownOrDeclined = true;
        const unknownAction =
          typeof policyCfg.conservative_unknown_action === 'string'
            ? policyCfg.conservative_unknown_action
            : 'URGENT_CLINICAL_REVIEW';
        conservativeGaps.push({
          question_key: qKey,
          answer_status: ans.answer_status,
          action: unknownAction,
        });
      } else if (
        ans.answer_status === 'UNKNOWN' ||
        ans.answer_status === 'DECLINED'
      ) {
        // Non-critical unknown/declined is NEVER treated as normal/healthy:
        // recorded conservatively as a clinical caveat flag for provider/matching.
        conservativeGaps.push({
          question_key: qKey,
          answer_status: ans.answer_status,
          action: 'CONSERVATIVE_CAVEAT_FLAG',
        });
        triggeredFlags.push({
          layer: 'L4_MISSING_CONTRADICTORY',
          question_key: qKey,
          code: `CONSERVATIVE_${ans.answer_status}`,
          severity: 'MODERATE',
        });
      }
    }

    // Contradiction check: red flags with routine declaration or unsafe modality
    if (redFlags.length > 0 && input.urgency_declared === 'routine') {
      conservativeGaps.push({
        code: 'CONTRADICTION_RED_FLAGS_WITH_ROUTINE_URGENCY',
        action: 'CONSERVATIVE_ESCALATE',
      });
    }

    const l4Outcome: SafetyLayerOutcome =
      hasInvalidated || hasRequiredMissing
        ? 'CONSERVATIVE_HOLD'
        : hasConservativeUnknownOrDeclined ||
            l4Matched.some((r) => r.routing_impact === 'URGENT_CLINICAL_REVIEW')
          ? 'URGENT_REVIEW'
          : conservativeGaps.length > 0 || l4Matched.length > 0
            ? 'WARNING_FLAG'
            : 'PASS';

    // ──────────────────────────────────────────────────────────────────
    // LAYER 5: Medication / Drug Safety Integration Contract (Consent-Gated)
    // ──────────────────────────────────────────────────────────────────
    const l5Matched = evaluateLayerRules('L5_MEDICATION_CONTRACT');
    let medicationGrantActive = false;
    if (input.service_case_id || input.medication_context_requested) {
      const medGrants = await this.rls.withActor(
        (actorMgr) =>
          actorMgr.getRepository(DataSharingGrant).find({
            where: {
              patient_owner_user_id: actor.user_id,
              status: 'ACTIVE',
            },
          }),
        actor.user_id,
      );
      medicationGrantActive = medGrants.some(
        (g) =>
          (!g.expires_at || g.expires_at.getTime() > now.getTime()) &&
          (g.allowed_data_types.includes('MEDICATIONS') ||
            g.allowed_data_types.includes('MEDICATION_ADHERENCE') ||
            g.allowed_data_types.includes('PRESCRIPTIONS')),
      );
    }
    const l5Outcome: SafetyLayerOutcome = l5Matched.some(
      (r) => r.routing_impact === 'EMERGENCY',
    )
      ? 'EMERGENCY_STOP'
      : l5Matched.some((r) => r.routing_impact === 'URGENT_CLINICAL_REVIEW')
        ? 'URGENT_REVIEW'
        : input.medication_context_requested && !medicationGrantActive
          ? 'CONTRACT_UNAVAILABLE'
          : l5Matched.length > 0
            ? 'WARNING_FLAG'
            : 'PASS';

    // ──────────────────────────────────────────────────────────────────
    // LAYER 6: Health Record / Measurements Integration Contract (Consent-Gated)
    // ──────────────────────────────────────────────────────────────────
    const l6Matched = evaluateLayerRules('L6_CLINICAL_RECORD_CONTRACT');
    let recordGrantActive = false;
    if (input.service_case_id || input.health_record_context_requested) {
      const recGrants = await this.rls.withActor(
        (actorMgr) =>
          actorMgr.getRepository(DataSharingGrant).find({
            where: {
              patient_owner_user_id: actor.user_id,
              status: 'ACTIVE',
            },
          }),
        actor.user_id,
      );
      recordGrantActive = recGrants.some(
        (g) =>
          (!g.expires_at || g.expires_at.getTime() > now.getTime()) &&
          (g.allowed_data_types.includes('HEALTH_OBSERVATIONS') ||
            g.allowed_data_types.includes('LAB_RESULTS') ||
            g.allowed_data_types.includes('CLINICAL_HISTORY')),
      );
    }
    const l6Outcome: SafetyLayerOutcome = l6Matched.some(
      (r) => r.routing_impact === 'EMERGENCY',
    )
      ? 'EMERGENCY_STOP'
      : l6Matched.some((r) => r.routing_impact === 'URGENT_CLINICAL_REVIEW')
        ? 'URGENT_REVIEW'
        : input.health_record_context_requested && !recordGrantActive
          ? 'CONTRACT_UNAVAILABLE'
          : l6Matched.length > 0
            ? 'WARNING_FLAG'
            : 'PASS';

    // ──────────────────────────────────────────────────────────────────
    // LAYER 7: Final Deterministic Disposition Synthesis
    // ──────────────────────────────────────────────────────────────────
    const allOutcomes: SafetyLayerOutcome[] = [
      l1Outcome,
      l2Outcome,
      l3Outcome,
      l4Outcome,
      l5Outcome,
      l6Outcome,
    ];
    let routingPath: SafetyRoutingPath = 'ROUTINE';
    let disposition: SafetyDisposition = 'CLEARED';
    let matchingPermitted = true;
    let l7Outcome: SafetyLayerOutcome = 'PASS';

    if (allOutcomes.includes('EMERGENCY_STOP')) {
      routingPath = 'EMERGENCY';
      disposition = 'BLOCKED_EMERGENCY';
      matchingPermitted = false;
      l7Outcome = 'EMERGENCY_STOP';
      if (!emergencyNoticeFa) {
        emergencyNoticeFa = SAFETY_DEFAULT_EMERGENCY_NOTICE_FA;
        emergencyNoticeEn = SAFETY_DEFAULT_EMERGENCY_NOTICE_EN;
      }
    } else if (l2Outcome === 'BLOCKED_SCOPE') {
      routingPath = 'URGENT_CLINICAL_REVIEW';
      disposition = 'BLOCKED_JURISDICTION';
      matchingPermitted = false;
      l7Outcome = 'BLOCKED_SCOPE';
    } else if (allOutcomes.includes('CONSERVATIVE_HOLD')) {
      routingPath = 'URGENT_CLINICAL_REVIEW';
      disposition = 'BLOCKED_INCOMPLETE_CLINICAL';
      matchingPermitted = false;
      l7Outcome = 'CONSERVATIVE_HOLD';
    } else if (allOutcomes.includes('URGENT_REVIEW')) {
      routingPath = 'URGENT_CLINICAL_REVIEW';
      disposition = 'HOLD_URGENT_REVIEW';
      matchingPermitted = false;
      l7Outcome = 'URGENT_REVIEW';
    } else if (
      allOutcomes.includes('WARNING_FLAG') ||
      allOutcomes.includes('CONTRACT_UNAVAILABLE')
    ) {
      routingPath = 'ROUTINE';
      disposition = 'CLEARED_WITH_FLAGS';
      matchingPermitted = true;
      l7Outcome = 'WARNING_FLAG';
    }

    // Supersede previous active assessments for the same CareRequest (immutable append-only history!)
    let nextVersion = 1;
    if (input.care_request_id) {
      const prior = await manager.getRepository(SafetyAssessment).find({
        where: { care_request_id: input.care_request_id },
        order: { assessment_version: 'DESC' },
      });
      if (prior.length > 0) {
        nextVersion = prior[0].assessment_version + 1;
        await manager
          .getRepository(SafetyAssessment)
          .update(
            { care_request_id: input.care_request_id, status: 'ACTIVE' },
            { status: 'SUPERSEDED' },
          );
      }
    }

    const fingerprint = createHash('sha256')
      .update(
        JSON.stringify({
          countryCode,
          provider: input.provider_type_target ?? 'any',
          modality: input.service_modality ?? 'text_consultation',
          urgency: input.urgency_declared ?? 'routine',
          redFlags,
          topicId,
          answers: Array.from(answersByKey.entries()),
        }),
      )
      .digest('hex');

    const assessmentRepo = manager.getRepository(SafetyAssessment);
    const assessment = await assessmentRepo.save(
      assessmentRepo.create({
        care_request_id: input.care_request_id ?? null,
        intake_session_id: input.intake_session_id ?? null,
        service_case_id: input.service_case_id ?? null,
        owner_user_id: actor.user_id,
        actual_patient_id: actualPatientId,
        assessment_version: nextVersion,
        trigger_source: input.trigger_source ?? 'CARE_REQUEST_SUBMIT',
        physical_country_code: countryCode,
        provider_type_target: input.provider_type_target ?? null,
        routing_path: routingPath,
        safety_disposition: disposition,
        matching_permitted: matchingPermitted,
        ai_execution_mode: SAFETY_AI_EXECUTION_MODE,
        pinned_policy_snapshot: {
          policy_id: policyRow.policy_id,
          version: policyRow.version,
          active_jurisdictions: activeJurisdictions,
          cross_border_enabled: crossBorderEnabled,
          ai_execution_mode: SAFETY_AI_EXECUTION_MODE,
        },
        pinned_rules_snapshot: scopedRules.map((r) => ({
          rule_id: r.rule_id,
          rule_key: r.rule_key,
          version: r.version,
          safety_layer: r.safety_layer,
          routing_impact: r.routing_impact,
        })),
        triggered_flags: triggeredFlags,
        conservative_gaps: conservativeGaps,
        integration_contracts: {
          L5_medication_contract: {
            requested: Boolean(input.medication_context_requested),
            consent_verified: medicationGrantActive,
            boundary: 'PHASE1_MEDICATION_READ_CONSENT_GATED',
          },
          L6_clinical_record_contract: {
            requested: Boolean(input.health_record_context_requested),
            consent_verified: recordGrantActive,
            boundary: 'PHASE2_DATA_SHARING_CONSENT_GATED',
          },
        },
        status: 'ACTIVE',
        input_fingerprint: fingerprint,
        answer_references: (input.answers ?? []).map((a) => ({
          question_key: a.question_key,
          answer_status: a.answer_status,
        })),
        reason_codes: triggeredFlags.map((f) => f.code as string),
        required_actions: triggeredFlags.map((f) => f.action as string),
        correlation_id: fingerprint.slice(0, 128),
        reassessment_of_id: null,
      }),
    );

    const layerDefs: Array<{
      code: SafetyLayerCode;
      order: number;
      outcome: SafetyLayerOutcome;
      matched: SafetyRule[];
      details: Record<string, unknown>;
    }> = [
      {
        code: 'L1_CRITICAL_RED_FLAG',
        order: 1,
        outcome: l1Outcome,
        matched: l1Matched,
        details: {
          red_flags_count: redFlags.length,
          emergency_triggered: l1Emergency,
        },
      },
      {
        code: 'L2_SCOPE_JURISDICTION',
        order: 2,
        outcome: l2Outcome,
        matched: l2Matched,
        details: {
          country_code: countryCode,
          jurisdiction_allowed: jurisdictionAllowed,
          reasons: l2Reasons,
          provider_type_target: input.provider_type_target ?? 'any_eligible',
        },
      },
      {
        code: 'L3_CLINICAL_PROTOCOL',
        order: 3,
        outcome: l3Outcome,
        matched: l3Matched,
        details: { evaluated_published_rules: scopedRules.length },
      },
      {
        code: 'L4_MISSING_CONTRADICTORY',
        order: 4,
        outcome: l4Outcome,
        matched: l4Matched,
        details: {
          gaps_count: conservativeGaps.length,
          has_invalidated: hasInvalidated,
          has_required_missing: hasRequiredMissing,
          has_conservative_unknown_or_declined:
            hasConservativeUnknownOrDeclined,
        },
      },
      {
        code: 'L5_MEDICATION_CONTRACT',
        order: 5,
        outcome: l5Outcome,
        matched: l5Matched,
        details: {
          requested: Boolean(input.medication_context_requested),
          consent_verified: medicationGrantActive,
        },
      },
      {
        code: 'L6_CLINICAL_RECORD_CONTRACT',
        order: 6,
        outcome: l6Outcome,
        matched: l6Matched,
        details: {
          requested: Boolean(input.health_record_context_requested),
          consent_verified: recordGrantActive,
        },
      },
      {
        code: 'L7_FINAL_DISPOSITION',
        order: 7,
        outcome: l7Outcome,
        matched: [],
        details: {
          routing_path: routingPath,
          safety_disposition: disposition,
          matching_permitted: matchingPermitted,
          ai_execution_mode: SAFETY_AI_EXECUTION_MODE,
        },
      },
    ];

    const layerRepo = manager.getRepository(SafetyLayerResult);
    const savedLayers: SafetyLayerResult[] = [];
    for (const ld of layerDefs) {
      savedLayers.push(
        await layerRepo.save(
          layerRepo.create({
            assessment_id: assessment.assessment_id,
            layer_code: ld.code,
            layer_order: ld.order,
            outcome: ld.outcome,
            matched_rule_keys: ld.matched.map((m) => m.rule_key),
            details: ld.details,
          }),
        ),
      );
    }

    // Create actionable queue record when Emergency or Urgent Clinical Review triggers
    let escalation: SafetyEscalation | null = null;
    if (routingPath === 'EMERGENCY' || disposition === 'HOLD_URGENT_REVIEW') {
      const slaMinutes = Number(policyCfg.urgent_review_sla_minutes ?? 30);
      const escRepo = manager.getRepository(SafetyEscalation);
      escalation = await escRepo.save(
        escRepo.create({
          assessment_id: assessment.assessment_id,
          care_request_id: input.care_request_id ?? null,
          service_case_id: input.service_case_id ?? null,
          owner_user_id: actor.user_id,
          escalation_type:
            routingPath === 'EMERGENCY'
              ? 'EMERGENCY_REDIRECT'
              : hasConservativeUnknownOrDeclined
                ? 'MISSING_DATA_SAFETY_HOLD'
                : 'URGENT_CLINICAL_REVIEW',
          severity: routingPath === 'EMERGENCY' ? 'CRITICAL' : 'HIGH',
          status: routingPath === 'EMERGENCY' ? 'ESCALATED_EMERGENCY' : 'OPEN',
          sla_due_at: new Date(now.getTime() + slaMinutes * 60_000),
          metadata: {
            physical_country_code: countryCode,
            routing_path: routingPath,
            safety_disposition: disposition,
            flags_count: triggeredFlags.length,
          },
        }),
      );
    }

    await this.audit.log({
      entityManager: manager,
      entityType: 'safety_assessment',
      entityId: assessment.assessment_id,
      action: `safety.assessment.${disposition.toLowerCase()}`,
      userId: actor.user_id,
      payload: {
        care_request_id: input.care_request_id ?? null,
        routing_path: routingPath,
        safety_disposition: disposition,
        matching_permitted: matchingPermitted,
        ai_execution_mode: SAFETY_AI_EXECUTION_MODE,
      },
    });

    // Emit non-PHI domain outbox event cleanly
    await this.emitDomainOutbox(manager, {
      event_type:
        routingPath === 'EMERGENCY'
          ? 'safety.emergency.triggered'
          : escalation
            ? 'safety.escalation.created'
            : 'safety.assessment.completed',
      aggregate_type: 'safety_assessment',
      aggregate_id: assessment.assessment_id,
      care_request_id: input.care_request_id ?? null,
      service_case_id: input.service_case_id ?? null,
      recipient_user_id: actor.user_id,
      dedupe_key: `safety_assessment:${assessment.assessment_id}:${disposition}`,
      payload: {
        assessment_id: assessment.assessment_id,
        routing_path: routingPath,
        safety_disposition: disposition,
        matching_permitted: matchingPermitted,
        escalation_id: escalation?.escalation_id ?? null,
      },
    });

    return {
      assessment,
      layers: savedLayers,
      escalation,
      emergency_notice_fa: emergencyNoticeFa,
      emergency_notice_en: emergencyNoticeEn,
    };
  }

  private async emitDomainOutbox(
    manager: EntityManager,
    params: {
      event_type: string;
      aggregate_type: string;
      aggregate_id: string;
      care_request_id: string | null;
      service_case_id: string | null;
      recipient_user_id: string;
      dedupe_key: string;
      payload: Record<string, unknown>;
    },
  ): Promise<void> {
    await manager.query(
      `INSERT INTO care_matching.domain_outbox_events (
         outbox_id, event_type, aggregate_type, aggregate_id,
         care_request_id, service_case_id, recipient_user_id,
         dedupe_key, payload, status, available_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, 'pending', now())
       ON CONFLICT (dedupe_key) DO NOTHING`,
      [
        randomUUID(),
        params.event_type,
        params.aggregate_type,
        params.aggregate_id,
        params.care_request_id,
        params.service_case_id,
        params.recipient_user_id,
        params.dedupe_key,
        JSON.stringify(params.payload),
      ],
    );
  }
}
