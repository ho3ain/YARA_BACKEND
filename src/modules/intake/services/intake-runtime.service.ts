import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import { EntityManager } from 'typeorm';

import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { AuditService } from '../../audit/services/audit.service';
import { EncryptionService } from '../../security/services/encryption.service';
import { RlsContextService } from '../../security/services/rls-context.service';
import { Patient } from '../../../entities/user-profiles/patient.entity';
import { Caregiver } from '../../../entities/user-profiles/caregiver.entity';
import { PatientStatus } from '../../userProfile/enums/patient-status.enum';
import { Connection } from '../../connection/entities/connection.entity';
import { ConnectionStatus } from '../../connection/enums/connection-status.enum';
import { ConnectionType } from '../../connection/enums/connection-type.enum';
import { RelationshipConsent } from '../../consents/entities/relationship-consent.entity';
import { CURRENT_POLICY_VERSION } from '../../consents/consent.policy';
import {
  CaseConsent,
  ServiceCase,
} from '../../service-case/entities/service-case.entity';
import {
  ServicePolicy,
  ServiceTopic,
  ServiceTypeConfig,
} from '../../service-case/entities/service-catalog.entity';
import { CaseAttachmentService } from '../../service-case/services/attachment.service';
import { attachmentResponse } from '../../service-case/services/response.mapper';
import { newCaseNumber, scopedKey } from '../../service-case/services/helpers';
import {
  ClinicalQuestion,
  ClinicalQuestionnaire,
  ClinicalRule,
  IntakeAnswer,
  IntakeAnswerRevision,
  IntakeSession,
  MatchingFeatureProfile,
  QuestionnaireItem,
  SupportedCountry,
} from '../entities/intake.entities';
import type {
  CreateDependentPatientDto,
  EvaluateCompatibilityDto,
  SaveIntakeAnswersDto,
  StartIntakeWizardDto,
  SubmitIntakeSessionDto,
} from '../dto/intake.dto';
import {
  ClinicalAiBoundaryService,
  ClinicalRuleEngineService,
  type AnswerSnapshotValue,
} from './clinical-rule-engine.service';
import { DomainIsolationService } from './domain-isolation.service';

export interface PinnedQuestionSnapshot {
  question_id: string;
  question_key: string;
  version: number;
  label_fa: string;
  label_en: string;
  help_text_fa: string | null;
  help_text_en: string | null;
  question_type: string;
  options: Array<Record<string, unknown>>;
  special_options: Record<string, unknown>;
  validation_rules: Record<string, unknown>;
  sensitivity_level: string;
  clinical_category: string;
  section_key: string;
  sort_order: number;
  required: boolean;
  visibility_rule: Record<string, unknown> | null;
}

export interface PinnedRuleSnapshot {
  rule_id: string;
  rule_key: string;
  version: number;
  rule_type: string;
  priority: number;
  condition_ast: Record<string, unknown>;
  effect_payload: Record<string, unknown>;
}

export interface PinnedSchemaSnapshot {
  questionnaire_id: string | null;
  questionnaire_key: string | null;
  questionnaire_version: number | null;
  title_fa: string;
  title_en: string;
  sections: Array<Record<string, unknown>>;
  clinical_safety_notices: Record<string, unknown>;
  items: PinnedQuestionSnapshot[];
  rules: PinnedRuleSnapshot[];
  ai_execution_mode: 'DISABLED_DETERMINISTIC_ONLY';
}

const EMERGENCY_DEFAULT_NOTICE_FA =
  'بر اساس علائم یا سطح فوریت اعلام‌شده، این مورد نیازمند بررسی فوری اورژانسی است و در بستر مشاوره غیرحضوری قابل ثبت نیست. لطفاً فوراً با اورژانس (۱۱۵) تماس بگیرید یا به نزدیک‌ترین مرکز درمانی مراجعه کنید.';
const EMERGENCY_DEFAULT_NOTICE_EN =
  'Based on the reported red-flag symptoms or urgency level, this situation requires immediate emergency care and cannot proceed as a standard consultation. Please contact emergency services immediately.';

@Injectable()
export class IntakeRuntimeService {
  constructor(
    private readonly rls: RlsContextService,
    private readonly encryption: EncryptionService,
    private readonly audit: AuditService,
    private readonly ruleEngine: ClinicalRuleEngineService,
    private readonly aiBoundary: ClinicalAiBoundaryService,
    private readonly isolation: DomainIsolationService,
    private readonly caseAttachments: CaseAttachmentService,
  ) {}

  /* ═══════════════════════════════════════════════════════════════════
   * 1. Published Topic Catalog, Countries, Sessions & Dependents
   * ═══════════════════════════════════════════════════════════════════ */

  listCountries(actor: AuthenticatedUser) {
    return this.rls.withActor(async (manager) => {
      const rows = await manager.getRepository(SupportedCountry).find({
        where: { active: true },
        order: { sort_order: 'ASC', name_en: 'ASC' },
      });
      return rows.map((c) => ({
        country_code: c.country_code,
        name_fa: c.name_fa,
        name_en: c.name_en,
        dial_code: c.dial_code,
        service_allowed: c.service_allowed,
        phase3_jurisdiction_active: Boolean(c.phase3_jurisdiction_active),
        requires_additional_notice: c.requires_additional_notice,
        notice_fa: c.notice_fa,
        notice_en: c.notice_en,
        sort_order: c.sort_order,
      }));
    }, actor.user_id);
  }

  listSessions(actor: AuthenticatedUser) {
    return this.rls.withActor(async (manager) => {
      const sessions = await manager.getRepository(IntakeSession).find({
        where: { owner_user_id: actor.user_id },
        order: { updated_at: 'DESC' },
        take: 50,
      });
      const activeSessions = sessions.filter((s) => !s.archived_at);
      if (!activeSessions.length) return [];

      const topicIds = Array.from(
        new Set(
          activeSessions
            .map((s) => s.topic_id)
            .filter((x): x is string => Boolean(x)),
        ),
      );
      const topics = topicIds.length
        ? await manager
            .getRepository(ServiceTopic)
            .createQueryBuilder('t')
            .where('t.topic_id IN (:...ids)', { ids: topicIds })
            .getMany()
        : [];
      const topicMap = new Map(topics.map((t) => [t.topic_id, t]));

      const profileIds = Array.from(
        new Set(activeSessions.map((s) => s.matching_profile_id)),
      );
      const profiles = profileIds.length
        ? await manager
            .getRepository(MatchingFeatureProfile)
            .createQueryBuilder('p')
            .where('p.profile_id IN (:...ids)', { ids: profileIds })
            .getMany()
        : [];
      const profileMap = new Map(profiles.map((p) => [p.profile_id, p]));

      const sessionIds = activeSessions.map((s) => s.session_id);
      const answers = await manager
        .getRepository(IntakeAnswer)
        .createQueryBuilder('a')
        .where('a.session_id IN (:...ids)', { ids: sessionIds })
        .getMany();
      const answersBySession = new Map<string, IntakeAnswer[]>();
      for (const a of answers) {
        const list = answersBySession.get(a.session_id) ?? [];
        list.push(a);
        answersBySession.set(a.session_id, list);
      }

      return activeSessions.map((s) => {
        const snap =
          (s.pinned_schema_snapshot as unknown as PinnedSchemaSnapshot) ?? null;
        const topic = s.topic_id ? topicMap.get(s.topic_id) : undefined;
        const profile = profileMap.get(s.matching_profile_id);
        const sessAnswers = answersBySession.get(s.session_id) ?? [];
        const answeredCount = sessAnswers.filter(
          (a) =>
            a.answer_status !== 'NOT_ANSWERED' &&
            a.answer_status !== 'INVALIDATED',
        ).length;
        const invalidatedCount = sessAnswers.filter(
          (a) => a.answer_status === 'INVALIDATED',
        ).length;
        return {
          ...s,
          topic_name_fa: topic?.name_fa ?? null,
          topic_name_en: topic?.name_en ?? null,
          questionnaire_title_fa: snap?.title_fa ?? null,
          questionnaire_title_en: snap?.title_en ?? null,
          total_items_count: Array.isArray(snap?.items) ? snap.items.length : 0,
          total_questions: Array.isArray(snap?.items) ? snap.items.length : 0,
          answered_count: answeredCount,
          invalidated_count: invalidatedCount,
          physical_country_code: profile?.physical_country_code ?? null,
          service_modality: profile?.service_modality ?? null,
          urgency_level: profile?.urgency_level ?? null,
          requester_type: profile?.requester_type ?? null,
        };
      });
    }, actor.user_id);
  }

  async listCompatibleProviders(
    actor: AuthenticatedUser,
    query: {
      topic_id?: string;
      physical_country_code?: string;
      service_type_key?: string;
      service_modality?: string;
    },
  ) {
    const country = query.physical_country_code?.trim().toUpperCase();
    const matchCriteria = await this.rls.withActor(async (manager) => {
      if (country) {
        const countryRow = await manager
          .getRepository(SupportedCountry)
          .findOne({ where: { country_code: country } });
        if (!countryRow || !countryRow.active || !countryRow.service_allowed) {
          return { blocked: true as const };
        }
      }

      let topic: ServiceTopic | null = null;
      if (query.topic_id) {
        topic = await manager
          .getRepository(ServiceTopic)
          .findOne({ where: { topic_id: query.topic_id } });
        if (!topic) {
          return { blocked: true as const };
        }
        if (
          topic.out_of_scope ||
          (topic.governance_status !== 'PUBLISHED' &&
            !(topic.governance_status === 'LEGACY_PHASE1' && topic.active))
        ) {
          return { blocked: true as const };
        }
        if (country) {
          const blocked = Array.isArray(
            topic.eligibility_rules?.blocked_countries,
          )
            ? (topic.eligibility_rules.blocked_countries as string[]).map((c) =>
                c.toUpperCase(),
              )
            : [];
          const allowed = Array.isArray(
            topic.eligibility_rules?.allowed_countries,
          )
            ? (topic.eligibility_rules.allowed_countries as string[]).map((c) =>
                c.toUpperCase(),
              )
            : [];
          if (
            blocked.includes(country) ||
            (allowed.length > 0 && !allowed.includes(country))
          ) {
            return { blocked: true as const };
          }
        }
      }

      const candidateServices = await this.resolveApprovedServiceTypes(
        manager,
        topic,
        query.service_type_key,
        query.service_modality,
      );
      if (
        (query.service_type_key ||
          (topic?.service_type_keys?.length ?? 0) > 0) &&
        candidateServices.length === 0
      ) {
        return { blocked: true as const };
      }
      if (candidateServices.length === 0) {
        return { blocked: true as const };
      }

      return {
        blocked: false as const,
        topic,
        requiredProviderTypes: Array.isArray(topic?.required_provider_types)
          ? topic.required_provider_types
          : [],
        serviceTypeIds: candidateServices.map((s) => s.service_type_id),
      };
    }, actor.user_id);

    if (matchCriteria.blocked) {
      return [];
    }

    const rows = await this.rls.withService(
      'consultation-lifecycle-ops',
      async (svc) => {
        const candidates = await svc.query<
          Array<{
            user_id: string;
            provider_type: string;
            approved_revision: number;
            display_name: string;
            headline: string | null;
            city: string | null;
            languages: string[] | null;
            accepting_cases: boolean | null;
          }>
        >(
          `SELECT a.user_id,
                  a.provider_type,
                  a.approved_revision,
                  COALESCE(
                    NULLIF(TRIM(COALESCE(d.first_name, ph.first_name, '') || ' ' || COALESCE(d.last_name, ph.last_name, '')), ''),
                    p.headline,
                    ''
                  ) AS display_name,
                  p.headline,
                  p.city,
                  p.languages,
                  pp.accepting_cases
           FROM user_profiles.provider_applications a
           JOIN user_profiles.provider_public_profiles p ON p.user_id = a.user_id
           LEFT JOIN user_profiles.doctors d ON d.user_id = a.user_id
           LEFT JOIN user_profiles.pharmacists ph ON ph.user_id = a.user_id
           LEFT JOIN pharmacist_services.provider_profiles pp ON pp.pharmacist_id = ph.pharmacist_id
           WHERE p.published = true
             AND a.eligibility_status = 'active'
             AND COALESCE(pp.accepting_cases, true) = true
             AND EXISTS (
               SELECT 1
               FROM service_case.service_types st
               WHERE st.service_type_id = ANY($1::uuid[])
                 AND user_profiles.provider_is_eligible(a.user_id, st.service_type_id) = true
             )
           ORDER BY display_name ASC`,
          [matchCriteria.serviceTypeIds],
        );

        const out: typeof candidates = [];
        for (const r of candidates) {
          if (
            matchCriteria.requiredProviderTypes.length > 0 &&
            !matchCriteria.requiredProviderTypes.includes(r.provider_type)
          ) {
            continue;
          }
          const phase1Match = await this.evaluateProviderPhase1ClaimsWithin(
            svc,
            r.user_id,
            matchCriteria.topic,
            country,
          );
          if (!phase1Match.specialtyOk || !phase1Match.countryOk) {
            continue;
          }
          out.push(r);
        }
        return out;
      },
    );

    return rows.map((r) => ({
      user_id: r.user_id,
      provider_type: r.provider_type,
      display_name: r.display_name,
      headline: r.headline ?? '',
      city: r.city ?? '',
      languages: r.languages ?? [],
    }));
  }

  listPublishedTopics(actor: AuthenticatedUser) {
    return this.rls.withActor(async (manager) => {
      const topics = await manager
        .getRepository(ServiceTopic)
        .createQueryBuilder('t')
        .where(
          `(t.governance_status = 'PUBLISHED' OR (t.governance_status = 'LEGACY_PHASE1' AND t.active = true))`,
        )
        .orderBy('t.sort_order', 'ASC')
        .addOrderBy('t.key', 'ASC')
        .getMany();

      const publishedQuestionnaires = await manager
        .getRepository(ClinicalQuestionnaire)
        .find({ where: { governance_status: 'PUBLISHED' } });
      const qnById = new Map(
        publishedQuestionnaires.map((q) => [q.questionnaire_id, q]),
      );
      const qnByTopic = new Map(
        publishedQuestionnaires
          .filter((q) => q.topic_id)
          .map((q) => [q.topic_id as string, q]),
      );
      const activeServices = await manager
        .getRepository(ServiceTypeConfig)
        .find({ where: { active: true } });
      const activeKeySet = new Set(
        activeServices.map((s) => `${s.domain}/${s.key}`),
      );
      const availableModalities: string[] = [];
      if (activeServices.some((s) => s.key.includes('text'))) {
        availableModalities.push('text_consultation');
      }
      if (
        activeServices.some(
          (s) => s.key.includes('phone') || s.key.includes('voice'),
        )
      ) {
        availableModalities.push('phone_consultation');
      }
      if (activeServices.some((s) => s.key.includes('video'))) {
        availableModalities.push('video_consultation');
      }
      if (activeServices.some((s) => s.key.includes('in_person'))) {
        availableModalities.push('in_person');
      }
      availableModalities.push('unsure');

      return {
        topics: topics.map((t) => {
          const linked =
            (t.linked_questionnaire_id
              ? qnById.get(t.linked_questionnaire_id)
              : undefined) ?? qnByTopic.get(t.topic_id);
          return {
            topic_id: t.topic_id,
            domain: t.domain,
            key: t.key,
            name_fa: t.name_fa,
            name_en: t.name_en,
            description_fa: t.description_fa,
            description_en: t.description_en,
            topic_scope: t.topic_scope,
            service_type_keys: t.service_type_keys,
            required_provider_types: t.required_provider_types,
            allowed_document_types: t.allowed_document_types,
            safety_rule_config: t.safety_rule_config,
            eligibility_rules: t.eligibility_rules,
            requires_clinical_intake: t.requires_clinical_intake,
            out_of_scope: t.out_of_scope,
            catalog_active:
              !Array.isArray(t.service_type_keys) ||
              t.service_type_keys.length === 0 ||
              t.service_type_keys.some((k) => activeKeySet.has(k)),
            linked_questionnaire: linked
              ? {
                  questionnaire_id: linked.questionnaire_id,
                  questionnaire_key: linked.questionnaire_key,
                  version: linked.version,
                  title_fa: linked.title_fa,
                  title_en: linked.title_en,
                }
              : null,
          };
        }),
        available_modalities: availableModalities,
        ai_boundary: this.aiBoundary.status(),
      };
    }, actor.user_id);
  }

  listRepresentedSubjects(actor: AuthenticatedUser) {
    return this.rls.withActor(async (manager) => {
      const selfPatient = await manager
        .getRepository(Patient)
        .findOne({ where: { user_id: actor.user_id } });

      const connections = await manager.getRepository(Connection).find({
        where: {
          acceptor_account_id: actor.user_id,
          connection_type: ConnectionType.CAREGIVER,
          status: ConnectionStatus.ACTIVE,
        },
      });
      const now = new Date();
      const activeConns = connections.filter(
        (c) => !c.revoked_at && (!c.expires_at || new Date(c.expires_at) > now),
      );
      const patientIds = activeConns.map((c) => c.target_person_id);
      const patients = patientIds.length
        ? await manager
            .getRepository(Patient)
            .createQueryBuilder('p')
            .where('p.patient_id IN (:...ids)', { ids: patientIds })
            .getMany()
        : [];
      const patientById = new Map(patients.map((p) => [p.patient_id, p]));

      const represented: Array<Record<string, unknown>> = [];
      for (const conn of activeConns) {
        const subject = patientById.get(conn.target_person_id);
        if (!subject) continue;
        const expectedSubjectUserId = subject.user_id ?? actor.user_id;
        const consent = await manager
          .getRepository(RelationshipConsent)
          .findOne({
            where: {
              relationship_id: conn.id,
              subject_user_id: expectedSubjectUserId,
              actor_user_id: actor.user_id,
              status: 'granted',
            },
          });
        if (!consent) continue;
        represented.push({
          connection_id: conn.id,
          relationship_type: conn.relationship_type,
          patient_id: subject.patient_id,
          first_name: subject.first_name,
          last_name: subject.last_name,
          nickname: subject.nickname,
          gender: subject.gender,
          age_band: this.isolation.deriveAgeBand(subject.date_of_birth),
          has_own_account: subject.user_id !== null,
        });
      }

      return {
        self_patient: selfPatient
          ? {
              patient_id: selfPatient.patient_id,
              first_name: selfPatient.first_name,
              last_name: selfPatient.last_name,
              age_band: this.isolation.deriveAgeBand(selfPatient.date_of_birth),
              gender: selfPatient.gender,
            }
          : null,
        represented_patients: represented,
      };
    }, actor.user_id);
  }

  createDependentPatient(
    actor: AuthenticatedUser,
    dto: CreateDependentPatientDto,
  ) {
    return this.rls.withActor(async (manager) => {
      const patientRepo = manager.getRepository(Patient);
      const caregiverRepo = manager.getRepository(Caregiver);
      const connRepo = manager.getRepository(Connection);
      const consentRepo = manager.getRepository(RelationshipConsent);

      const dependent = await patientRepo.save(
        patientRepo.create({
          user_id: null,
          is_self: false,
          first_name: dto.first_name.trim(),
          last_name: dto.last_name.trim(),
          date_of_birth: dto.date_of_birth ? new Date(dto.date_of_birth) : null,
          gender: dto.gender ?? null,
          nickname: dto.nickname ?? null,
          status: PatientStatus.ACTIVE,
        }),
      );

      let caregiver = await caregiverRepo.findOne({
        where: { user_id: actor.user_id },
      });
      if (!caregiver) {
        caregiver = await caregiverRepo.save(
          caregiverRepo.create({
            user_id: actor.user_id,
            first_name: 'سرپرست',
            last_name: 'حساب',
            relationship_to_patient: dto.relationship_type ?? 'family_member',
          }),
        );
      }

      const defaultPerms = [
        'view_medications',
        'view_adherence',
        'view_symptoms',
        'view_measurements',
      ];
      const conn = await connRepo.save(
        connRepo.create({
          requester_person_id: dependent.patient_id,
          target_person_id: dependent.patient_id,
          acceptor_person_id: caregiver.caregiver_id,
          acceptor_account_id: actor.user_id,
          connection_type: ConnectionType.CAREGIVER,
          relationship_type: dto.relationship_type ?? 'family_member',
          permissions: defaultPerms,
          status: ConnectionStatus.ACTIVE,
        }),
      );

      await consentRepo.save(
        consentRepo.create({
          relationship_id: conn.id,
          subject_user_id: actor.user_id,
          actor_user_id: actor.user_id,
          revision: 1,
          policy_version: CURRENT_POLICY_VERSION,
          permission_snapshot: defaultPerms,
          status: 'granted',
          granted_at: new Date(),
          granted_by: actor.user_id,
        }),
      );

      await this.audit.log({
        entityType: 'dependent_patient',
        entityId: dependent.patient_id,
        action: 'intake.dependent.created',
        userId: actor.user_id,
        payload: { connection_id: conn.id },
        entityManager: manager,
      });

      return {
        patient_id: dependent.patient_id,
        connection_id: conn.id,
        age_band: this.isolation.deriveAgeBand(dependent.date_of_birth),
        gender: dependent.gender,
      };
    }, actor.user_id);
  }

  /* ═══════════════════════════════════════════════════════════════════
   * 2. Compatibility & Safety Evaluation (Direct Provider + Physical Country)
   * ═══════════════════════════════════════════════════════════════════ */

  evaluateCompatibility(
    actor: AuthenticatedUser,
    dto: EvaluateCompatibilityDto,
  ) {
    return this.rls.withActor(
      (manager) => this.evaluateCompatibilityWithin(manager, actor, dto),
      actor.user_id,
    );
  }

  private async evaluateCompatibilityWithin(
    manager: EntityManager,
    actor: AuthenticatedUser,
    dto: EvaluateCompatibilityDto,
  ): Promise<{
    compatible: boolean;
    blocked: boolean;
    safety_disposition: 'CLEAR' | 'RED_FLAG_WARNING' | 'EMERGENCY_REDIRECT';
    reasons: string[];
    notice_fa: string | null;
    notice_en: string | null;
    resolved_topic: ServiceTopic | null;
    resolved_provider: {
      user_id: string;
      provider_type: string;
      display_name: string;
    } | null;
  }> {
    const reasons: string[] = [];
    let resolvedTopic: ServiceTopic | null = null;
    const country = dto.physical_country_code.trim().toUpperCase();

    const countryRow = await manager
      .getRepository(SupportedCountry)
      .findOne({ where: { country_code: country } });
    if (!countryRow || !countryRow.active || !countryRow.service_allowed) {
      reasons.push('COUNTRY_NOT_SUPPORTED');
    }

    if (dto.topic_id && !dto.topic_unsure) {
      resolvedTopic = await manager
        .getRepository(ServiceTopic)
        .findOne({ where: { topic_id: dto.topic_id } });
      if (!resolvedTopic) {
        throw new NotFoundException('TOPIC_NOT_FOUND');
      }
      if (
        resolvedTopic.governance_status !== 'PUBLISHED' &&
        !(
          resolvedTopic.governance_status === 'LEGACY_PHASE1' &&
          resolvedTopic.active
        )
      ) {
        reasons.push('TOPIC_NOT_PUBLISHED');
      }
      if (resolvedTopic.out_of_scope) {
        reasons.push('TOPIC_OUT_OF_SCOPE');
      }
      const blockedCountries = Array.isArray(
        resolvedTopic.eligibility_rules?.blocked_countries,
      )
        ? (resolvedTopic.eligibility_rules.blocked_countries as string[])
        : [];
      const allowedCountries = Array.isArray(
        resolvedTopic.eligibility_rules?.allowed_countries,
      )
        ? (resolvedTopic.eligibility_rules.allowed_countries as string[])
        : [];
      if (blockedCountries.map((c) => c.toUpperCase()).includes(country)) {
        reasons.push('COUNTRY_NOT_SUPPORTED_FOR_TOPIC');
      }
      if (
        allowedCountries.length > 0 &&
        !allowedCountries.map((c) => c.toUpperCase()).includes(country)
      ) {
        reasons.push('COUNTRY_NOT_IN_ALLOWED_JURISDICTIONS');
      }
    }

    // Emergency & red-flag gate (applies BEFORE direct-provider or matching)
    const redFlags = dto.emergency_red_flags ?? [];
    if (dto.urgency_level === 'emergency_flagged' || redFlags.length > 0) {
      const safetyCfg = resolvedTopic?.safety_rule_config ?? {};
      return {
        compatible: false,
        blocked: true,
        safety_disposition: 'EMERGENCY_REDIRECT',
        reasons: ['EMERGENCY_RED_FLAG_TRIGGERED', ...reasons],
        notice_fa:
          typeof safetyCfg.emergency_notice_fa === 'string'
            ? safetyCfg.emergency_notice_fa
            : EMERGENCY_DEFAULT_NOTICE_FA,
        notice_en:
          typeof safetyCfg.emergency_notice_en === 'string'
            ? safetyCfg.emergency_notice_en
            : EMERGENCY_DEFAULT_NOTICE_EN,
        resolved_topic: resolvedTopic,
        resolved_provider: null,
      };
    }

    let resolvedProvider: {
      user_id: string;
      provider_type: string;
      display_name: string;
    } | null = null;

    if (dto.target_provider_user_id) {
      const candidateServices = await this.resolveApprovedServiceTypes(
        manager,
        resolvedTopic,
        undefined,
        dto.service_modality,
      );
      const serviceIds = candidateServices.map((s) => s.service_type_id);

      const providerCheck = await this.rls.withService(
        'consultation-lifecycle-ops',
        async (svc) => {
          const [eligibilityRow] = await svc.query<
            Array<{
              base_eligible: boolean;
              service_eligible: boolean;
            }>
          >(
            `SELECT user_profiles.provider_is_eligible($1, NULL) AS base_eligible,
                    CASE
                      WHEN COALESCE(array_length($2::uuid[], 1), 0) = 0 THEN false
                      ELSE EXISTS (
                        SELECT 1
                        FROM service_case.service_types st
                        WHERE st.service_type_id = ANY($2::uuid[])
                          AND user_profiles.provider_is_eligible($1, st.service_type_id) = true
                      )
                    END AS service_eligible`,
            [dto.target_provider_user_id, serviceIds],
          );
          const [appRow] = await svc.query<
            Array<{
              provider_type: string;
              eligibility_status: string;
              published: boolean | null;
              accepting_cases: boolean | null;
              display_name: string | null;
            }>
          >(
            `SELECT a.provider_type,
                    a.eligibility_status,
                    p.published,
                    pp.accepting_cases,
                    COALESCE(
                      NULLIF(TRIM(COALESCE(d.first_name, ph.first_name, '') || ' ' || COALESCE(d.last_name, ph.last_name, '')), ''),
                      p.headline,
                      ''
                    ) AS display_name
             FROM user_profiles.provider_applications a
             LEFT JOIN user_profiles.provider_public_profiles p ON p.user_id = a.user_id
             LEFT JOIN user_profiles.doctors d ON d.user_id = a.user_id
             LEFT JOIN user_profiles.pharmacists ph ON ph.user_id = a.user_id
             LEFT JOIN pharmacist_services.provider_profiles pp ON pp.pharmacist_id = ph.pharmacist_id
             WHERE a.user_id = $1`,
            [dto.target_provider_user_id],
          );
          const claimsCheck = await this.evaluateProviderPhase1ClaimsWithin(
            svc,
            dto.target_provider_user_id!,
            resolvedTopic,
            country,
          );
          return { eligibilityRow, appRow, claimsCheck };
        },
      );
      if (
        !providerCheck.eligibilityRow?.base_eligible ||
        !providerCheck.appRow ||
        providerCheck.appRow.eligibility_status !== 'active'
      ) {
        reasons.push('PROVIDER_NOT_ELIGIBLE');
      } else {
        resolvedProvider = {
          user_id: dto.target_provider_user_id,
          provider_type: providerCheck.appRow.provider_type,
          display_name: providerCheck.appRow.display_name ?? '',
        };
        if (providerCheck.appRow.accepting_cases === false) {
          reasons.push('PROVIDER_NOT_ACCEPTING_CASES');
        }
        if (!providerCheck.eligibilityRow.service_eligible) {
          reasons.push('PROVIDER_NOT_AUTHORIZED_FOR_SERVICE');
        }
        if (
          resolvedTopic?.required_provider_types?.length &&
          !resolvedTopic.required_provider_types.includes(
            providerCheck.appRow.provider_type,
          )
        ) {
          reasons.push('PROVIDER_TOPIC_TYPE_INCOMPATIBLE');
        }
        if (!providerCheck.claimsCheck.specialtyOk) {
          reasons.push('PROVIDER_SPECIALTY_OR_QUALIFICATION_MISMATCH');
        }
        if (!providerCheck.claimsCheck.countryOk) {
          reasons.push('PROVIDER_COUNTRY_NOT_SUPPORTED');
        }
      }
    }

    // Subject access check even during compatibility probe (prevent IDOR probing)
    if (dto.requester_type === 'representative' && dto.actual_patient_id) {
      await this.resolveRepresentedPatient(
        manager,
        actor,
        dto.actual_patient_id,
      );
    }

    return {
      compatible: reasons.length === 0,
      blocked: reasons.length > 0,
      safety_disposition: reasons.length > 0 ? 'RED_FLAG_WARNING' : 'CLEAR',
      reasons,
      notice_fa:
        reasons.length > 0
          ? 'شرایط انتخاب‌شده با موضوع یا متخصص سازگار نیست.'
          : null,
      notice_en:
        reasons.length > 0
          ? 'Selected parameters are incompatible with the topic, country, or provider.'
          : null,
      resolved_topic: resolvedTopic,
      resolved_provider: resolvedProvider,
    };
  }

  /* ═══════════════════════════════════════════════════════════════════
   * 3. Start Layer-1 Wizard + Pin Questionnaire Version
   * ═══════════════════════════════════════════════════════════════════ */

  startSession(
    actor: AuthenticatedUser,
    dto: StartIntakeWizardDto,
    idempotencyKey?: string,
  ) {
    return this.rls.withActor(async (manager) => {
      const sessionRepo = manager.getRepository(IntakeSession);
      if (idempotencyKey) {
        const existing = await sessionRepo.findOne({
          where: {
            owner_user_id: actor.user_id,
            idempotency_key: idempotencyKey,
          },
        });
        if (existing) {
          return this.hydrateSessionResponse(manager, actor, existing);
        }
      }

      // Subject resolution (Identity Domain — Domain 1)
      let subjectPatient: Patient | null = null;
      let representativeRelationshipId: string | null = null;

      if (dto.requester_type === 'self') {
        if (dto.actual_patient_id) {
          const p = await manager
            .getRepository(Patient)
            .findOne({ where: { patient_id: dto.actual_patient_id } });
          if (!p || p.user_id !== actor.user_id) {
            throw new ForbiddenException('SUBJECT_ACCESS_DENIED');
          }
          subjectPatient = p;
        } else {
          subjectPatient = await manager
            .getRepository(Patient)
            .findOne({ where: { user_id: actor.user_id } });
        }
      } else {
        if (dto.actual_patient_id) {
          const resolved = await this.resolveRepresentedPatient(
            manager,
            actor,
            dto.actual_patient_id,
          );
          subjectPatient = resolved.patient;
          representativeRelationshipId = resolved.connection.id;
        } else if (dto.dependent_patient) {
          // Inline dependent creation inside transaction
          const createdDep = await this.createDependentInline(
            manager,
            actor,
            dto.dependent_patient,
          );
          subjectPatient = createdDep.patient;
          representativeRelationshipId = createdDep.connection.id;
        } else {
          throw new BadRequestException(
            'REPRESENTATIVE_REQUIRES_ACTUAL_PATIENT_OR_DEPENDENT',
          );
        }
      }

      // Compatibility + Emergency stop check
      const compat = await this.evaluateCompatibilityWithin(manager, actor, {
        ...dto,
        actual_patient_id: subjectPatient?.patient_id,
      });

      const ageBand =
        this.isolation.deriveAgeBand(subjectPatient?.date_of_birth) ??
        dto.age_band ??
        null;
      const bioSex =
        subjectPatient?.gender ?? dto.biological_sex_category ?? null;
      const profileId = randomUUID();
      const pseudonymId = this.isolation.derivePseudonym(
        actor.user_id,
        profileId,
      );

      // Domain 3: Blind Matching Feature Store (NO direct PII / NO clinical answers)
      const matchingRepo = manager.getRepository(MatchingFeatureProfile);
      const matchingProfile = await matchingRepo.save(
        matchingRepo.create({
          profile_id: profileId,
          pseudonym_id: pseudonymId,
          owner_user_id: actor.user_id,
          actual_patient_id: subjectPatient?.patient_id ?? null,
          requester_type: dto.requester_type,
          representative_relationship_id: representativeRelationshipId,
          age_band: ageBand,
          biological_sex_category: bioSex,
          physical_country_code: dto.physical_country_code.trim().toUpperCase(),
          preferred_language: dto.preferred_language ?? 'fa',
          service_modality: dto.service_modality,
          urgency_level: dto.urgency_level,
          safety_screen_result:
            compat.safety_disposition === 'EMERGENCY_REDIRECT'
              ? 'emergency_blocked'
              : compat.safety_disposition === 'RED_FLAG_WARNING'
                ? 'red_flag_warning'
                : 'clear',
          topic_id: compat.resolved_topic?.topic_id ?? null,
          topic_unsure: dto.topic_unsure ?? false,
          target_provider_user_id: dto.target_provider_user_id ?? null,
          provenance_summary: {
            source: 'layer1_wizard',
            age_band_source: subjectPatient?.date_of_birth
              ? 'identity_profile_derived'
              : 'self_reported_band',
            requester_type: dto.requester_type,
            accessibility_requirements: dto.accessibility_requirements ?? [],
            ai_execution_mode: 'DISABLED_DETERMINISTIC_ONLY',
          },
          compatibility_result: {
            compatible: compat.compatible,
            reasons: compat.reasons,
            safety_disposition: compat.safety_disposition,
          },
        }),
      );

      if (compat.safety_disposition === 'EMERGENCY_REDIRECT') {
        const stopped = await sessionRepo.save(
          sessionRepo.create({
            matching_profile_id: matchingProfile.profile_id,
            owner_user_id: actor.user_id,
            actual_patient_id: subjectPatient?.patient_id ?? null,
            topic_id: compat.resolved_topic?.topic_id ?? null,
            pinned_questionnaire_id: null,
            pinned_questionnaire_version: null,
            pinned_schema_snapshot: {
              questionnaire_id: null,
              questionnaire_key: null,
              questionnaire_version: null,
              title_fa: 'هشدار ایمنی و ارجاع اورژانسی',
              title_en: 'Emergency Safety Redirect',
              sections: [],
              clinical_safety_notices: {
                emergency_notice_fa: compat.notice_fa,
                emergency_notice_en: compat.notice_en,
              },
              items: [],
              rules: [],
              ai_execution_mode: 'DISABLED_DETERMINISTIC_ONLY',
            },
            status: 'EMERGENCY_STOPPED',
            idempotency_key: idempotencyKey ?? null,
            safety_evaluation: {
              emergency_redirect: {
                triggered: true,
                notice_fa: compat.notice_fa,
                notice_en: compat.notice_en,
              },
            },
            ai_execution_mode: 'DISABLED_DETERMINISTIC_ONLY',
          }),
        );
        return this.hydrateSessionResponse(manager, actor, stopped);
      }

      if (compat.blocked) {
        throw new ConflictException({
          error_code: compat.reasons[0] ?? 'COMPATIBILITY_FAILED',
          message: compat.notice_en ?? 'Compatibility check failed',
          details: compat,
        });
      }

      // Resolve & PIN published questionnaire + rules at session start (§6.1)
      const pinned = await this.resolveAndPinQuestionnaire(
        manager,
        compat.resolved_topic,
      );

      const created = await sessionRepo.save(
        sessionRepo.create({
          matching_profile_id: matchingProfile.profile_id,
          owner_user_id: actor.user_id,
          actual_patient_id: subjectPatient?.patient_id ?? null,
          topic_id: compat.resolved_topic?.topic_id ?? null,
          pinned_questionnaire_id: pinned.questionnaire_id,
          pinned_questionnaire_version: pinned.questionnaire_version,
          pinned_schema_snapshot: pinned as unknown as Record<string, unknown>,
          status: 'IN_PROGRESS',
          last_step_key: 'layer2_start',
          idempotency_key: idempotencyKey ?? null,
          safety_evaluation: {
            safety_disposition: compat.safety_disposition,
            blind_matching_features:
              this.isolation.toBlindMatchingFeatures(matchingProfile),
          },
          ai_execution_mode: 'DISABLED_DETERMINISTIC_ONLY',
        }),
      );

      await this.audit.log({
        entityType: 'intake_session',
        entityId: created.session_id,
        action: 'intake.session.started',
        userId: actor.user_id,
        payload: {
          pinned_questionnaire_id: created.pinned_questionnaire_id,
          pinned_questionnaire_version: created.pinned_questionnaire_version,
          requester_type: dto.requester_type,
        },
        entityManager: manager,
      });

      return this.hydrateSessionResponse(manager, actor, created);
    }, actor.user_id);
  }

  /* ═══════════════════════════════════════════════════════════════════
   * 4. Dynamic Questionnaire Runtime + Immutable Answer Revision History
   * ═══════════════════════════════════════════════════════════════════ */

  getSession(actor: AuthenticatedUser, sessionId: string) {
    return this.rls.withActor(async (manager) => {
      const session = await this.loadOwnedSession(manager, actor, sessionId);
      return this.hydrateSessionResponse(manager, actor, session);
    }, actor.user_id);
  }

  saveAnswers(
    actor: AuthenticatedUser,
    sessionId: string,
    dto: SaveIntakeAnswersDto,
  ) {
    return this.rls.withActor(async (manager) => {
      const session = await this.loadOwnedSession(
        manager,
        actor,
        sessionId,
        true,
      );
      if (session.status !== 'IN_PROGRESS') {
        throw new ConflictException(`SESSION_NOT_EDITABLE:${session.status}`);
      }
      const snapshot =
        session.pinned_schema_snapshot as unknown as PinnedSchemaSnapshot;
      const itemsById = new Map(
        (snapshot.items ?? []).map((i) => [i.question_id, i]),
      );

      const matchingProfile = await manager
        .getRepository(MatchingFeatureProfile)
        .findOne({ where: { profile_id: session.matching_profile_id } });
      const provenance =
        matchingProfile?.requester_type === 'representative'
          ? 'representative_reported'
          : 'patient_reported';

      const ansRepo = manager.getRepository(IntakeAnswer);
      const revRepo = manager.getRepository(IntakeAnswerRevision);
      const changedQuestionKeys: string[] = [];

      for (const input of dto.answers) {
        const pinnedItem = itemsById.get(input.question_id);
        if (!pinnedItem) {
          throw new BadRequestException(
            `QUESTION_NOT_IN_PINNED_SESSION:${input.question_id}`,
          );
        }
        this.validateAnswerInput(pinnedItem, input.answer_status, input.value);
        changedQuestionKeys.push(pinnedItem.question_key);

        const encryptedValue =
          input.answer_status === 'ANSWERED'
            ? this.encryption.encrypt(JSON.stringify(input.value))
            : null;

        const existing = await ansRepo.findOne({
          where: {
            session_id: session.session_id,
            question_id: pinnedItem.question_id,
          },
          lock: { mode: 'pessimistic_write' },
        });

        const wasInvalidated = existing?.answer_status === 'INVALIDATED';
        let answerRow: IntakeAnswer;
        let nextRevNo: number;
        if (!existing) {
          nextRevNo = 1;
          answerRow = await ansRepo.save(
            ansRepo.create({
              session_id: session.session_id,
              question_id: pinnedItem.question_id,
              question_key: pinnedItem.question_key,
              question_version: pinnedItem.version,
              answer_status: input.answer_status,
              value_encrypted: encryptedValue,
              provenance_type: provenance,
              current_revision_no: 1,
              updated_by: actor.user_id,
              invalidated_at: null,
              invalidation_reason: null,
              invalidated_by_question_key: null,
            }),
          );
        } else {
          nextRevNo = existing.current_revision_no + 1;
          existing.answer_status = input.answer_status;
          existing.value_encrypted = encryptedValue;
          existing.provenance_type = provenance;
          existing.current_revision_no = nextRevNo;
          existing.updated_by = actor.user_id;
          existing.invalidated_at = null;
          existing.invalidation_reason = null;
          existing.invalidated_by_question_key = null;
          answerRow = await ansRepo.save(existing);
        }

        // Preserve full immutable revision history (never overwrite prior revisions)
        await revRepo.save(
          revRepo.create({
            answer_id: answerRow.answer_id,
            session_id: session.session_id,
            question_id: pinnedItem.question_id,
            question_version: pinnedItem.version,
            revision_no: nextRevNo,
            answer_status: input.answer_status,
            value_encrypted: encryptedValue,
            provenance_type: provenance,
            change_reason:
              input.change_reason ??
              (wasInvalidated ? 'RECONFIRMED_AFTER_INVALIDATION' : null),
            changed_by: actor.user_id,
          }),
        );
      }

      // Clinical Integrity (Phase 2.1): Any previously answered dependent question
      // that is now hidden due to an upstream answer change MUST be marked
      // INVALIDATED without deleting/overwriting its encrypted history or revisions.
      const postAnswers = await ansRepo.find({
        where: { session_id: session.session_id },
        lock: { mode: 'pessimistic_write' },
      });
      const evalAnswersByKey = new Map<string, AnswerSnapshotValue>();
      for (const a of postAnswers) {
        const val =
          a.answer_status === 'INVALIDATED' || !a.value_encrypted
            ? null
            : (JSON.parse(
                this.encryption.decrypt(a.value_encrypted),
              ) as unknown);
        evalAnswersByKey.set(a.question_key, {
          answer_status: a.answer_status,
          value: val,
        });
      }
      const postEval = this.ruleEngine.evaluateSessionRules({
        items: snapshot.items ?? [],
        rules: snapshot.rules ?? [],
        answersByKey: evalAnswersByKey,
        context: matchingProfile
          ? {
              age_band: matchingProfile.age_band,
              biological_sex_category: matchingProfile.biological_sex_category,
              physical_country_code: matchingProfile.physical_country_code,
              service_modality: matchingProfile.service_modality,
              urgency_level: matchingProfile.urgency_level,
              requester_type: matchingProfile.requester_type,
            }
          : {},
      });

      const triggerKeySummary = changedQuestionKeys.join(',').slice(0, 120);
      const invalidationTime = new Date();
      for (const ans of postAnswers) {
        if (postEval.visible_question_ids.has(ans.question_id)) continue;
        if (
          ans.answer_status === 'INVALIDATED' ||
          ans.answer_status === 'NOT_ANSWERED'
        ) {
          continue;
        }
        const nextRevNo = ans.current_revision_no + 1;
        ans.answer_status = 'INVALIDATED';
        ans.invalidated_at = invalidationTime;
        ans.invalidation_reason = 'DEPENDENCY_CONDITION_NO_LONGER_MET';
        ans.invalidated_by_question_key = triggerKeySummary || null;
        ans.current_revision_no = nextRevNo;
        ans.updated_by = actor.user_id;
        await ansRepo.save(ans);

        await revRepo.save(
          revRepo.create({
            answer_id: ans.answer_id,
            session_id: session.session_id,
            question_id: ans.question_id,
            question_version: ans.question_version,
            revision_no: nextRevNo,
            answer_status: 'INVALIDATED',
            value_encrypted: ans.value_encrypted,
            provenance_type: 'system_derived',
            change_reason: `DEPENDENCY_CONDITION_NO_LONGER_MET:${triggerKeySummary}`,
            changed_by: actor.user_id,
          }),
        );
      }

      if (dto.last_step_key !== undefined) {
        session.last_step_key = dto.last_step_key;
      }
      session.row_version += 1;
      await manager.getRepository(IntakeSession).save(session);

      return this.hydrateSessionResponse(manager, actor, session);
    }, actor.user_id);
  }

  getAnswerRevisions(actor: AuthenticatedUser, sessionId: string) {
    return this.rls.withActor(async (manager) => {
      const session = await this.loadOwnedSession(manager, actor, sessionId);
      const revisions = await manager.getRepository(IntakeAnswerRevision).find({
        where: { session_id: session.session_id },
        order: { created_at: 'ASC', revision_no: 'ASC' },
      });
      return revisions.map((rev) => ({
        revision_id: rev.revision_id,
        answer_id: rev.answer_id,
        question_id: rev.question_id,
        question_version: rev.question_version,
        revision_no: rev.revision_no,
        answer_status: rev.answer_status,
        value: rev.value_encrypted
          ? (JSON.parse(
              this.encryption.decrypt(rev.value_encrypted),
            ) as unknown)
          : null,
        provenance_type: rev.provenance_type,
        change_reason: rev.change_reason,
        changed_by: rev.changed_by,
        created_at: rev.created_at,
      }));
    }, actor.user_id);
  }

  /* ═══════════════════════════════════════════════════════════════════
   * 5. Submit Session -> Evaluate Safety + Create Canonical ServiceCase
   * ═══════════════════════════════════════════════════════════════════ */

  submitSession(
    actor: AuthenticatedUser,
    sessionId: string,
    dto: SubmitIntakeSessionDto,
    idempotencyKey?: string,
  ) {
    if (!dto.confirm_accuracy) {
      throw new BadRequestException('ACCURACY_CONFIRMATION_REQUIRED');
    }
    return this.rls.withActor(async (manager) => {
      const session = await this.loadOwnedSession(
        manager,
        actor,
        sessionId,
        true,
      );
      if (session.status === 'SUBMITTED' && session.case_id) {
        const existingCase = await manager
          .getRepository(ServiceCase)
          .findOne({ where: { case_id: session.case_id } });
        return {
          status: session.status,
          session_id: session.session_id,
          case_id: session.case_id,
          case_number: existingCase?.case_number ?? null,
          emergency_stopped: false,
          evaluation: session.safety_evaluation,
        };
      }
      if (session.status !== 'IN_PROGRESS') {
        throw new ConflictException(
          `SESSION_NOT_SUBMITTABLE:${session.status}`,
        );
      }

      const hydrated = await this.hydrateSessionResponse(
        manager,
        actor,
        session,
      );
      const evaluation = hydrated.evaluation;

      // Deterministic Emergency Redirect Check
      if (evaluation.emergency_redirect.triggered) {
        session.status = 'EMERGENCY_STOPPED';
        session.safety_evaluation = evaluation;
        session.row_version += 1;
        await manager.getRepository(IntakeSession).save(session);
        return {
          status: 'EMERGENCY_STOPPED' as const,
          session_id: session.session_id,
          case_id: null,
          case_number: null,
          emergency_stopped: true,
          evaluation,
        };
      }

      // Check invalidated visible answers first (clinical integrity re-confirmation)
      const answerByQ = new Map(
        hydrated.answers.map((a) => [a.question_id, a]),
      );
      const invalidatedKeys: string[] = [];
      const missing: string[] = [];
      for (const item of hydrated.items) {
        if (!item.visible) continue;
        const ans = answerByQ.get(item.question_id);
        if (ans?.answer_status === 'INVALIDATED') {
          invalidatedKeys.push(item.question_key);
          continue;
        }
        if (
          item.effective_required &&
          (!ans || ans.answer_status === 'NOT_ANSWERED')
        ) {
          missing.push(item.question_key);
        }
      }
      if (invalidatedKeys.length > 0) {
        throw new BadRequestException({
          error_code: 'INVALIDATED_ANSWERS_REQUIRE_RECONFIRMATION',
          message:
            'Previously invalidated answers must be explicitly re-confirmed before submission',
          details: { invalidated_question_keys: invalidatedKeys },
        });
      }
      if (missing.length > 0) {
        throw new BadRequestException({
          error_code: 'REQUIRED_QUESTIONS_UNANSWERED',
          message: 'Required visible questions must be answered',
          details: { missing_question_keys: missing },
        });
      }

      const matchingProfile = await manager
        .getRepository(MatchingFeatureProfile)
        .findOne({ where: { profile_id: session.matching_profile_id } });
      if (!matchingProfile) {
        throw new NotFoundException('MATCHING_PROFILE_NOT_FOUND');
      }

      const topic = session.topic_id
        ? await manager
            .getRepository(ServiceTopic)
            .findOne({ where: { topic_id: session.topic_id } })
        : null;

      // Resolve active ServiceTypeConfig cleanly without bypassing product approval
      const serviceType = await this.resolveActiveServiceType(
        manager,
        dto.service_type_key,
        topic,
        hydrated.pinned_schema.service_domain ?? 'pharmacist_services',
      );

      const patientRow = session.actual_patient_id
        ? await manager
            .getRepository(Patient)
            .findOne({ where: { patient_id: session.actual_patient_id } })
        : null;

      const caseRepo = manager.getRepository(ServiceCase);
      const canonicalSessionDedupe = scopedKey([
        'intake_submit',
        actor.user_id,
        session.session_id,
      ]);
      const caseDedupe = idempotencyKey
        ? scopedKey([
            'intake_submit',
            actor.user_id,
            session.session_id,
            idempotencyKey,
          ])
        : canonicalSessionDedupe;

      const existingDraft = session.case_id
        ? await caseRepo.findOne({
            where: {
              case_id: session.case_id,
              owner_user_id: actor.user_id,
            },
          })
        : await caseRepo.findOne({
            where: [
              { owner_user_id: actor.user_id, create_dedupe_key: caseDedupe },
              {
                owner_user_id: actor.user_id,
                create_dedupe_key: canonicalSessionDedupe,
              },
            ],
          });

      const summaryPlain =
        dto.summary_note?.trim() ??
        `Structured intake session ${session.session_id} (${hydrated.answers.length} items)`;

      let createdCase: ServiceCase;
      if (existingDraft && existingDraft.status === 'draft') {
        existingDraft.domain = serviceType.domain;
        existingDraft.service_type_id = serviceType.service_type_id;
        existingDraft.service_type_key = serviceType.key;
        existingDraft.service_type_version = serviceType.version;
        existingDraft.safety_disposition = {
          safety_flags: evaluation.safety_flags,
          document_requirements: evaluation.document_requirements,
          ai_execution_mode: 'DISABLED_DETERMINISTIC_ONLY',
        };
        existingDraft.question_encrypted =
          this.encryption.encrypt(summaryPlain);
        existingDraft.catalog_snapshot = {
          pinned_questionnaire_id: session.pinned_questionnaire_id,
          pinned_questionnaire_version: session.pinned_questionnaire_version,
          blind_matching_pseudonym: matchingProfile.pseudonym_id,
        };
        createdCase = await caseRepo.save(existingDraft);
      } else if (existingDraft) {
        session.case_id = existingDraft.case_id;
        session.status = 'SUBMITTED';
        session.submitted_at = existingDraft.submitted_at ?? new Date();
        await manager.getRepository(IntakeSession).save(session);
        return {
          status: 'SUBMITTED' as const,
          session_id: session.session_id,
          case_id: existingDraft.case_id,
          case_number: existingDraft.case_number,
          emergency_stopped: false,
          evaluation,
        };
      } else {
        createdCase = await caseRepo.save(
          caseRepo.create({
            case_number: newCaseNumber(),
            domain: serviceType.domain,
            service_type_id: serviceType.service_type_id,
            service_type_key: serviceType.key,
            service_type_version: serviceType.version,
            owner_user_id: actor.user_id,
            patient_user_id:
              matchingProfile.requester_type === 'self'
                ? actor.user_id
                : (patientRow?.user_id ?? null),
            actual_patient_id: session.actual_patient_id,
            requester_type: matchingProfile.requester_type,
            representative_relationship_id:
              matchingProfile.representative_relationship_id,
            physical_country_code: matchingProfile.physical_country_code,
            target_provider_user_id: matchingProfile.target_provider_user_id,
            intake_session_id: session.session_id,
            matching_profile_id: matchingProfile.profile_id,
            safety_disposition: {
              safety_flags: evaluation.safety_flags,
              document_requirements: evaluation.document_requirements,
              ai_execution_mode: 'DISABLED_DETERMINISTIC_ONLY',
            },
            topic_id: session.topic_id,
            question_encrypted: this.encryption.encrypt(summaryPlain),
            priority:
              matchingProfile.urgency_level === 'urgent'
                ? 'urgent'
                : 'standard',
            status: 'draft',
            create_dedupe_key: caseDedupe,
            catalog_snapshot: {
              pinned_questionnaire_id: session.pinned_questionnaire_id,
              pinned_questionnaire_version:
                session.pinned_questionnaire_version,
              blind_matching_pseudonym: matchingProfile.pseudonym_id,
            },
          }),
        );
      }

      // Optional explicit case consent binding if granted during submission
      if (dto.consent_granted) {
        const policy = await manager.getRepository(ServicePolicy).findOne({
          where: { domain: serviceType.domain, key: 'consent', active: true },
        });
        if (policy) {
          const purposes = (policy.config.approved_purposes ?? {}) as Record<
            string,
            Record<string, unknown>
          >;
          const purposeKey =
            dto.purpose && purposes[dto.purpose]
              ? dto.purpose
              : Object.keys(purposes)[0];
          const purposeCfg = purposeKey ? purposes[purposeKey] : null;
          if (purposeCfg && Array.isArray(purposeCfg.scopes)) {
            await manager.getRepository(CaseConsent).save({
              case_id: createdCase.case_id,
              patient_user_id: createdCase.patient_user_id ?? actor.user_id,
              purpose: purposeKey,
              scopes: purposeCfg.scopes as string[],
              policy_version:
                typeof policy.config.policy_version === 'string'
                  ? policy.config.policy_version
                  : '1',
              approved_purpose_version:
                typeof policy.config.policy_version === 'string'
                  ? policy.config.policy_version
                  : '1',
              consent_text_version:
                typeof purposeCfg.text_version === 'string'
                  ? purposeCfg.text_version
                  : '1',
              status: 'granted',
              granted_at: new Date(),
              expires_at: new Date(Date.now() + 72 * 3_600_000),
            });
          }
        }
      }

      session.case_id = createdCase.case_id;
      session.status = 'SUBMITTED';
      session.submitted_at = new Date();
      session.safety_evaluation = evaluation;
      session.row_version += 1;
      await manager.getRepository(IntakeSession).save(session);

      matchingProfile.service_case_id = createdCase.case_id;
      await manager.getRepository(MatchingFeatureProfile).save(matchingProfile);

      await this.audit.log({
        entityType: 'intake_session',
        entityId: session.session_id,
        action: 'intake.session.submitted',
        userId: actor.user_id,
        payload: {
          case_id: createdCase.case_id,
          safety_flags_count: evaluation.safety_flags.length,
        },
        entityManager: manager,
      });

      return {
        status: 'SUBMITTED' as const,
        session_id: session.session_id,
        case_id: createdCase.case_id,
        case_number: createdCase.case_number,
        emergency_stopped: false,
        evaluation,
      };
    }, actor.user_id);
  }

  /* ═══════════════════════════════════════════════════════════════════
   * Helpers
   * ═══════════════════════════════════════════════════════════════════ */

  private async resolveRepresentedPatient(
    manager: EntityManager,
    actor: AuthenticatedUser,
    actualPatientId: string,
  ): Promise<{ patient: Patient; connection: Connection }> {
    const patient = await manager
      .getRepository(Patient)
      .findOne({ where: { patient_id: actualPatientId } });
    if (!patient) throw new NotFoundException('ACTUAL_PATIENT_NOT_FOUND');
    if (patient.user_id === actor.user_id) {
      throw new BadRequestException('SELF_MUST_USE_REQUESTER_TYPE_SELF');
    }

    const caregiver = await manager
      .getRepository(Caregiver)
      .findOne({ where: { user_id: actor.user_id } });
    if (!caregiver) {
      throw new ForbiddenException('REPRESENTATIVE_RELATIONSHIP_REQUIRED');
    }

    const conn = await manager.getRepository(Connection).findOne({
      where: {
        connection_type: ConnectionType.CAREGIVER,
        requester_person_id: patient.patient_id,
        target_person_id: patient.patient_id,
        acceptor_person_id: caregiver.caregiver_id,
        acceptor_account_id: actor.user_id,
        status: ConnectionStatus.ACTIVE,
      },
    });
    const now = new Date();
    if (
      !conn ||
      conn.revoked_at ||
      (conn.expires_at && new Date(conn.expires_at) <= now)
    ) {
      throw new ForbiddenException('ACTIVE_REPRESENTATIVE_CONNECTION_REQUIRED');
    }

    const expectedSubjectUserId = patient.user_id ?? actor.user_id;
    const consent = await manager.getRepository(RelationshipConsent).findOne({
      where: {
        relationship_id: conn.id,
        subject_user_id: expectedSubjectUserId,
        actor_user_id: actor.user_id,
        status: 'granted',
      },
    });
    if (!consent) {
      throw new ForbiddenException('REPRESENTATIVE_CONSENT_REQUIRED');
    }
    return { patient, connection: conn };
  }

  private async createDependentInline(
    manager: EntityManager,
    actor: AuthenticatedUser,
    dto: CreateDependentPatientDto,
  ): Promise<{ patient: Patient; connection: Connection }> {
    const dependent = await manager.getRepository(Patient).save(
      manager.getRepository(Patient).create({
        user_id: null,
        is_self: false,
        first_name: dto.first_name.trim(),
        last_name: dto.last_name.trim(),
        date_of_birth: dto.date_of_birth ? new Date(dto.date_of_birth) : null,
        gender: dto.gender ?? null,
        nickname: dto.nickname ?? null,
        status: PatientStatus.ACTIVE,
      }),
    );

    let caregiver = await manager
      .getRepository(Caregiver)
      .findOne({ where: { user_id: actor.user_id } });
    if (!caregiver) {
      caregiver = await manager.getRepository(Caregiver).save(
        manager.getRepository(Caregiver).create({
          user_id: actor.user_id,
          first_name: 'سرپرست',
          last_name: 'حساب',
          relationship_to_patient: dto.relationship_type ?? 'family_member',
        }),
      );
    }

    const perms = [
      'view_medications',
      'view_adherence',
      'view_symptoms',
      'view_measurements',
    ];
    const conn = await manager.getRepository(Connection).save(
      manager.getRepository(Connection).create({
        requester_person_id: dependent.patient_id,
        target_person_id: dependent.patient_id,
        acceptor_person_id: caregiver.caregiver_id,
        acceptor_account_id: actor.user_id,
        connection_type: ConnectionType.CAREGIVER,
        relationship_type: dto.relationship_type ?? 'family_member',
        permissions: perms,
        status: ConnectionStatus.ACTIVE,
      }),
    );

    await manager.getRepository(RelationshipConsent).save(
      manager.getRepository(RelationshipConsent).create({
        relationship_id: conn.id,
        subject_user_id: actor.user_id,
        actor_user_id: actor.user_id,
        revision: 1,
        policy_version: CURRENT_POLICY_VERSION,
        permission_snapshot: perms,
        status: 'granted',
        granted_at: new Date(),
        granted_by: actor.user_id,
      }),
    );
    return { patient: dependent, connection: conn };
  }

  private async resolveAndPinQuestionnaire(
    manager: EntityManager,
    topic: ServiceTopic | null,
  ): Promise<PinnedSchemaSnapshot & { service_domain?: string }> {
    const qnRepo = manager.getRepository(ClinicalQuestionnaire);
    let qn: ClinicalQuestionnaire | null = null;
    if (topic?.linked_questionnaire_id) {
      const linkedQn = await qnRepo.findOne({
        where: { questionnaire_id: topic.linked_questionnaire_id },
      });
      if (linkedQn?.governance_status === 'PUBLISHED') {
        qn = linkedQn;
      } else {
        // Under non-owner RLS (yara_runtime), non-PUBLISHED rows (e.g. SUSPENDED or DEPRECATED)
        // are hidden from the patient actor. Inspect status read-only via allowlisted
        // service context so SUSPENDED questionnaires always fail closed instead of falling back.
        const linkedMeta =
          linkedQn ??
          (await this.rls.withService('pharmacist-ops', (svc) =>
            svc.getRepository(ClinicalQuestionnaire).findOne({
              where: { questionnaire_id: topic.linked_questionnaire_id! },
            }),
          ));
        if (!linkedMeta) {
          throw new ConflictException('LINKED_QUESTIONNAIRE_NOT_PUBLISHED');
        }
        if (linkedMeta.governance_status === 'SUSPENDED') {
          throw new ConflictException('QUESTIONNAIRE_SUSPENDED');
        }
        const latestPublishedForKey = await qnRepo.findOne({
          where: {
            questionnaire_key: linkedMeta.questionnaire_key,
            governance_status: 'PUBLISHED',
          },
          order: { version: 'DESC' },
        });
        if (latestPublishedForKey) {
          qn = latestPublishedForKey;
        } else {
          const latestVersion = await this.rls.withService(
            'pharmacist-ops',
            (svc) =>
              svc.getRepository(ClinicalQuestionnaire).findOne({
                where: { questionnaire_key: linkedMeta.questionnaire_key },
                order: { version: 'DESC' },
              }),
          );
          if (latestVersion?.governance_status === 'SUSPENDED') {
            throw new ConflictException('QUESTIONNAIRE_SUSPENDED');
          }
          throw new ConflictException('LINKED_QUESTIONNAIRE_NOT_PUBLISHED');
        }
      }
    }
    if (!qn && topic) {
      qn = await qnRepo.findOne({
        where: { topic_id: topic.topic_id, governance_status: 'PUBLISHED' },
        order: { version: 'DESC' },
      });
      if (!qn) {
        const latestForTopic = await this.rls.withService(
          'pharmacist-ops',
          (svc) =>
            svc.getRepository(ClinicalQuestionnaire).findOne({
              where: { topic_id: topic.topic_id },
              order: { version: 'DESC' },
            }),
        );
        if (latestForTopic?.governance_status === 'SUSPENDED') {
          throw new ConflictException('QUESTIONNAIRE_SUSPENDED');
        }
      }
    }
    if (!qn) {
      // Unsure or general intake fallback: look for published general questionnaire
      qn = await qnRepo.findOne({
        where: {
          questionnaire_key: 'general_intake',
          governance_status: 'PUBLISHED',
        },
        order: { version: 'DESC' },
      });
    }
    if (!qn) {
      return {
        questionnaire_id: null,
        questionnaire_key: null,
        questionnaire_version: null,
        title_fa: topic?.name_fa ?? 'پرسشنامه ارزیابی اولیه',
        title_en: topic?.name_en ?? 'Initial Clinical Assessment',
        sections: [],
        clinical_safety_notices: topic?.safety_rule_config ?? {},
        items: [],
        rules: [],
        ai_execution_mode: 'DISABLED_DETERMINISTIC_ONLY',
        service_domain: topic?.domain ?? 'pharmacist_services',
      };
    }

    const items = await manager.getRepository(QuestionnaireItem).find({
      where: { questionnaire_id: qn.questionnaire_id },
      order: { sort_order: 'ASC' },
    });
    const questions = items.length
      ? await manager
          .getRepository(ClinicalQuestion)
          .createQueryBuilder('q')
          .where('q.question_id IN (:...ids)', {
            ids: items.map((i) => i.question_id),
          })
          .getMany()
      : [];
    const qMap = new Map(questions.map((q) => [q.question_id, q]));

    const rules = await manager
      .getRepository(ClinicalRule)
      .createQueryBuilder('r')
      .where(`r.governance_status = 'PUBLISHED'`)
      .andWhere(
        `(r.questionnaire_id = :qnId${topic ? ' OR r.topic_id = :topicId' : ''})`,
        {
          qnId: qn.questionnaire_id,
          ...(topic ? { topicId: topic.topic_id } : {}),
        },
      )
      .orderBy('r.priority', 'ASC')
      .getMany();

    return {
      questionnaire_id: qn.questionnaire_id,
      questionnaire_key: qn.questionnaire_key,
      questionnaire_version: qn.version,
      title_fa: qn.title_fa,
      title_en: qn.title_en,
      sections: qn.sections,
      clinical_safety_notices: qn.clinical_safety_notices,
      service_domain: qn.service_domain,
      items: items
        .map((item): PinnedQuestionSnapshot | null => {
          const q = qMap.get(item.question_id);
          if (!q) return null;
          return {
            question_id: q.question_id,
            question_key: q.question_key,
            version: q.version,
            label_fa: q.label_fa,
            label_en: q.label_en,
            help_text_fa: q.help_text_fa,
            help_text_en: q.help_text_en,
            question_type: q.question_type,
            options: q.options,
            special_options: q.special_options,
            validation_rules: {
              ...q.validation_rules,
              ...(item.override_validation ?? {}),
            },
            sensitivity_level: q.sensitivity_level,
            clinical_category: q.clinical_category,
            section_key: item.section_key,
            sort_order: item.sort_order,
            required: item.required,
            visibility_rule: item.visibility_rule,
          };
        })
        .filter((x): x is PinnedQuestionSnapshot => x !== null),
      rules: rules.map((r) => ({
        rule_id: r.rule_id,
        rule_key: r.rule_key,
        version: r.version,
        rule_type: r.rule_type,
        priority: r.priority,
        condition_ast: r.condition_ast,
        effect_payload: r.effect_payload,
      })),
      ai_execution_mode: 'DISABLED_DETERMINISTIC_ONLY',
    };
  }

  private async loadOwnedSession(
    manager: EntityManager,
    actor: AuthenticatedUser,
    sessionId: string,
    forWrite = false,
  ): Promise<IntakeSession> {
    const session = await manager.getRepository(IntakeSession).findOne({
      where: { session_id: sessionId },
      ...(forWrite ? { lock: { mode: 'pessimistic_write' } } : {}),
    });
    if (!session) throw new NotFoundException('INTAKE_SESSION_NOT_FOUND');
    if (session.owner_user_id !== actor.user_id) {
      throw new ForbiddenException('INTAKE_SESSION_ACCESS_DENIED');
    }
    return session;
  }

  private validateAnswerInput(
    q: PinnedQuestionSnapshot,
    status: string,
    value: unknown,
  ): void {
    const sp = q.special_options ?? {};
    if (status === 'NONE_OF_THE_ABOVE' && sp.none_of_the_above === false) {
      throw new BadRequestException(
        `SPECIAL_OPTION_NOT_ENABLED:NONE_OF_THE_ABOVE:${q.question_key}`,
      );
    }
    if (status === 'UNKNOWN' && sp.unknown === false) {
      throw new BadRequestException(
        `SPECIAL_OPTION_NOT_ENABLED:UNKNOWN:${q.question_key}`,
      );
    }
    if (status === 'DECLINED' && sp.declined === false) {
      throw new BadRequestException(
        `SPECIAL_OPTION_NOT_ENABLED:DECLINED:${q.question_key}`,
      );
    }
    if (status !== 'ANSWERED') return;

    if (value === undefined || value === null || value === '') {
      throw new BadRequestException(
        `ANSWER_VALUE_REQUIRED_WHEN_ANSWERED:${q.question_key}`,
      );
    }
    const rules = q.validation_rules ?? {};
    if (q.question_type === 'NUMBER' || q.question_type === 'SCALE') {
      const n = Number(value);
      if (!Number.isFinite(n)) {
        throw new BadRequestException(
          `INVALID_NUMERIC_ANSWER:${q.question_key}`,
        );
      }
      if (typeof rules.min === 'number' && n < rules.min) {
        throw new BadRequestException(`VALUE_BELOW_MIN:${q.question_key}`);
      }
      if (typeof rules.max === 'number' && n > rules.max) {
        throw new BadRequestException(`VALUE_ABOVE_MAX:${q.question_key}`);
      }
    } else if (q.question_type === 'BOOLEAN' && typeof value !== 'boolean') {
      throw new BadRequestException(`INVALID_BOOLEAN_ANSWER:${q.question_key}`);
    } else if (
      (q.question_type === 'SHORT_TEXT' || q.question_type === 'LONG_TEXT') &&
      typeof value !== 'string'
    ) {
      throw new BadRequestException(`INVALID_TEXT_ANSWER:${q.question_key}`);
    } else if (q.question_type === 'DATE') {
      if (
        typeof value !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}/.test(value.trim()) ||
        Number.isNaN(Date.parse(value))
      ) {
        throw new BadRequestException(`INVALID_DATE_ANSWER:${q.question_key}`);
      }
    } else if (q.question_type === 'DATETIME') {
      if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) {
        throw new BadRequestException(
          `INVALID_DATETIME_ANSWER:${q.question_key}`,
        );
      }
    } else if (q.question_type === 'DURATION') {
      const validNum =
        typeof value === 'number' && Number.isFinite(value) && value > 0;
      const validStr =
        typeof value === 'string' &&
        /^\d+(\.\d+)?\s*(s|sec|m|min|h|hr|d|day|days|w|wk|mo|y)?$/i.test(
          value.trim(),
        );
      const validObj =
        typeof value === 'object' &&
        value !== null &&
        !Array.isArray(value) &&
        typeof (value as Record<string, unknown>).value === 'number' &&
        Number.isFinite((value as Record<string, unknown>).value) &&
        Number((value as Record<string, unknown>).value) > 0;
      if (!validNum && !validStr && !validObj) {
        throw new BadRequestException(
          `INVALID_DURATION_ANSWER:${q.question_key}`,
        );
      }
    } else if (q.question_type === 'FILE_DOCUMENT_REFERENCE') {
      const validStr = typeof value === 'string' && value.trim().length > 0;
      const validObj =
        typeof value === 'object' &&
        value !== null &&
        !Array.isArray(value) &&
        (typeof (value as Record<string, unknown>).attachment_id === 'string' ||
          typeof (value as Record<string, unknown>).document_type === 'string');
      if (!validStr && !validObj) {
        throw new BadRequestException(
          `INVALID_DOCUMENT_REFERENCE:${q.question_key}`,
        );
      }
    } else if (q.question_type === 'SINGLE_SELECT') {
      const allowed = q.options.map((o) => {
        const raw = o.key ?? o.value;
        return typeof raw === 'string' || typeof raw === 'number'
          ? String(raw)
          : '';
      });
      const valStr =
        typeof value === 'string' || typeof value === 'number'
          ? String(value)
          : '';
      if (allowed.length > 0 && (!valStr || !allowed.includes(valStr))) {
        throw new BadRequestException(`INVALID_OPTION:${q.question_key}`);
      }
    } else if (q.question_type === 'MULTI_SELECT') {
      if (!Array.isArray(value) || value.length === 0) {
        throw new BadRequestException(`INVALID_MULTI_SELECT:${q.question_key}`);
      }
      const allowed = new Set(q.options.map((o) => String(o.key ?? o.value)));
      if (allowed.size > 0 && value.some((v) => !allowed.has(String(v)))) {
        throw new BadRequestException(`INVALID_MULTI_OPTION:${q.question_key}`);
      }
    }
  }

  async listSessionAttachments(actor: AuthenticatedUser, sessionId: string) {
    const session = await this.rls.withActor(
      (manager) => this.loadOwnedSession(manager, actor, sessionId),
      actor.user_id,
    );
    if (!session.case_id) return [];
    const rows = await this.caseAttachments.listForCase(session.case_id, actor);
    return rows.map(attachmentResponse);
  }

  async uploadSessionAttachment(
    actor: AuthenticatedUser,
    sessionId: string,
    input: {
      declaredMimeType: string;
      fileName: string;
      contentBase64: string;
      questionId?: string;
      documentType?: string;
      idempotencyKey?: string;
    },
  ) {
    const caseId = await this.rls.withActor(async (manager) => {
      const session = await this.loadOwnedSession(
        manager,
        actor,
        sessionId,
        true,
      );
      if (session.status !== 'IN_PROGRESS' && session.status !== 'SUBMITTED') {
        throw new ConflictException(`SESSION_NOT_ATTACHABLE:${session.status}`);
      }
      if (session.case_id) return session.case_id;

      const matchingProfile = await manager
        .getRepository(MatchingFeatureProfile)
        .findOne({ where: { profile_id: session.matching_profile_id } });
      if (!matchingProfile) {
        throw new NotFoundException('MATCHING_PROFILE_NOT_FOUND');
      }
      const topic = session.topic_id
        ? await manager
            .getRepository(ServiceTopic)
            .findOne({ where: { topic_id: session.topic_id } })
        : null;
      const snapshot =
        session.pinned_schema_snapshot as unknown as PinnedSchemaSnapshot & {
          service_domain?: string;
        };
      const serviceType = await this.resolveActiveServiceType(
        manager,
        undefined,
        topic,
        snapshot?.service_domain ?? 'pharmacist_services',
      );
      const patientRow = session.actual_patient_id
        ? await manager
            .getRepository(Patient)
            .findOne({ where: { patient_id: session.actual_patient_id } })
        : null;
      const caseRepo = manager.getRepository(ServiceCase);
      const canonicalSessionDedupe = scopedKey([
        'intake_submit',
        actor.user_id,
        session.session_id,
      ]);
      const existing = await caseRepo.findOne({
        where: {
          owner_user_id: actor.user_id,
          create_dedupe_key: canonicalSessionDedupe,
        },
      });
      const draftCase =
        existing ??
        (await caseRepo.save(
          caseRepo.create({
            case_number: newCaseNumber(),
            domain: serviceType.domain,
            service_type_id: serviceType.service_type_id,
            service_type_key: serviceType.key,
            service_type_version: serviceType.version,
            owner_user_id: actor.user_id,
            patient_user_id:
              matchingProfile.requester_type === 'self'
                ? actor.user_id
                : (patientRow?.user_id ?? null),
            actual_patient_id: session.actual_patient_id,
            requester_type: matchingProfile.requester_type,
            representative_relationship_id:
              matchingProfile.representative_relationship_id,
            physical_country_code: matchingProfile.physical_country_code,
            target_provider_user_id: matchingProfile.target_provider_user_id,
            intake_session_id: session.session_id,
            matching_profile_id: matchingProfile.profile_id,
            topic_id: session.topic_id,
            question_encrypted: this.encryption.encrypt(
              `Structured intake session ${session.session_id} (draft with clinical documents)`,
            ),
            priority:
              matchingProfile.urgency_level === 'urgent'
                ? 'urgent'
                : 'standard',
            status: 'draft',
            create_dedupe_key: canonicalSessionDedupe,
            catalog_snapshot: {
              pinned_questionnaire_id: session.pinned_questionnaire_id,
              pinned_questionnaire_version:
                session.pinned_questionnaire_version,
              blind_matching_pseudonym: matchingProfile.pseudonym_id,
            },
          }),
        ));

      session.case_id = draftCase.case_id;
      session.row_version += 1;
      await manager.getRepository(IntakeSession).save(session);
      matchingProfile.service_case_id = draftCase.case_id;
      await manager.getRepository(MatchingFeatureProfile).save(matchingProfile);
      return draftCase.case_id;
    }, actor.user_id);

    const row = await this.caseAttachments.upload(caseId, actor, {
      declaredMimeType: input.declaredMimeType,
      fileName: input.fileName,
      contentBase64: input.contentBase64,
      idempotencyKey: input.idempotencyKey,
      intakeSessionId: sessionId,
      questionId: input.questionId,
      documentType: input.documentType,
    });
    return attachmentResponse(row);
  }

  private async hydrateSessionResponse(
    manager: EntityManager,
    _actor: AuthenticatedUser,
    session: IntakeSession,
  ) {
    const snapshot =
      session.pinned_schema_snapshot as unknown as PinnedSchemaSnapshot & {
        service_domain?: string;
      };
    const matching = await manager
      .getRepository(MatchingFeatureProfile)
      .findOne({ where: { profile_id: session.matching_profile_id } });
    const rawAnswers = await manager
      .getRepository(IntakeAnswer)
      .find({ where: { session_id: session.session_id } });

    const decodedAnswers = rawAnswers.map((a) => {
      const decrypted = a.value_encrypted
        ? (JSON.parse(this.encryption.decrypt(a.value_encrypted)) as unknown)
        : null;
      return {
        answer_id: a.answer_id,
        question_id: a.question_id,
        question_key: a.question_key,
        question_version: a.question_version,
        answer_status: a.answer_status,
        value: a.answer_status === 'INVALIDATED' ? null : decrypted,
        prior_value: a.answer_status === 'INVALIDATED' ? decrypted : null,
        invalidated_at: a.invalidated_at,
        invalidation_reason: a.invalidation_reason,
        invalidated_by_question_key: a.invalidated_by_question_key,
        provenance_type: a.provenance_type,
        current_revision_no: a.current_revision_no,
        updated_at: a.updated_at,
      };
    });

    const answersByKey = new Map<string, AnswerSnapshotValue>(
      decodedAnswers.map((a) => [
        a.question_key,
        { answer_status: a.answer_status, value: a.value },
      ]),
    );
    const context = matching
      ? {
          age_band: matching.age_band,
          biological_sex_category: matching.biological_sex_category,
          physical_country_code: matching.physical_country_code,
          service_modality: matching.service_modality,
          urgency_level: matching.urgency_level,
          requester_type: matching.requester_type,
        }
      : {};

    const evaluation = this.ruleEngine.evaluateSessionRules({
      items: snapshot.items ?? [],
      rules: snapshot.rules ?? [],
      answersByKey,
      context,
    });

    const answers = decodedAnswers.map((a) => ({
      ...a,
      requires_reconfirmation:
        a.answer_status === 'INVALIDATED' &&
        evaluation.visible_question_ids.has(a.question_id),
    }));

    const items = (snapshot.items ?? []).map((item) => {
      const visible = evaluation.visible_question_ids.has(item.question_id);
      const override = evaluation.required_overrides.get(item.question_id);
      return {
        ...item,
        visible,
        effective_required: override !== undefined ? override : item.required,
      };
    });

    const attachments = session.case_id
      ? await manager.query<
          Array<{
            attachment_id: string;
            case_id: string;
            detected_mime_type: string;
            size_bytes: number;
            scan_status: string;
            scan_state: string;
            intake_session_id: string | null;
            question_id: string | null;
            document_type: string | null;
            created_at: Date;
          }>
        >(
          `SELECT attachment_id, case_id, detected_mime_type, size_bytes, scan_status, scan_state, intake_session_id, question_id, document_type, created_at
           FROM service_case.attachments
           WHERE case_id = $1 AND deleted_at IS NULL AND archived_at IS NULL
           ORDER BY created_at DESC`,
          [session.case_id],
        )
      : [];

    const invalidatedQuestionKeys = answers
      .filter((a) => a.requires_reconfirmation)
      .map((a) => a.question_key);

    return {
      session_id: session.session_id,
      case_id: session.case_id,
      status: session.status,
      last_step_key: session.last_step_key,
      pinned_questionnaire_id: session.pinned_questionnaire_id,
      pinned_questionnaire_version: session.pinned_questionnaire_version,
      pinned_schema: snapshot,
      items,
      answers,
      attachments,
      blind_matching_features: matching
        ? this.isolation.toBlindMatchingFeatures(matching)
        : null,
      evaluation: {
        safety_flags: evaluation.safety_flags,
        emergency_redirect: evaluation.emergency_redirect,
        document_requirements: evaluation.document_requirements,
        invalidated_question_keys: invalidatedQuestionKeys,
        matched_rules_count: evaluation.matched_rules.filter((m) => m.matched)
          .length,
      },
      ai_boundary: this.aiBoundary.status(),
      started_at: session.started_at,
      submitted_at: session.submitted_at,
      updated_at: session.updated_at,
    };
  }

  private async resolveApprovedServiceTypes(
    manager: EntityManager,
    topic: ServiceTopic | null,
    explicitKey?: string,
    modality?: string,
  ): Promise<ServiceTypeConfig[]> {
    const activeApproved = await manager.getRepository(ServiceTypeConfig).find({
      where: { active: true, approval_status: 'product_approved' },
    });
    let candidates = activeApproved;
    if (explicitKey) {
      const [domainPart, keyPart] = explicitKey.includes('/')
        ? explicitKey.split('/', 2)
        : [undefined, explicitKey];
      return candidates.filter(
        (s) => s.key === keyPart && (!domainPart || s.domain === domainPart),
      );
    }
    if (
      topic &&
      Array.isArray(topic.service_type_keys) &&
      topic.service_type_keys.length > 0
    ) {
      const pairs = topic.service_type_keys.map((raw) => {
        if (raw.includes('/')) {
          const [d, k] = raw.split('/', 2);
          return { domain: d, key: k };
        }
        return { domain: topic.domain, key: raw };
      });
      candidates = candidates.filter((s) =>
        pairs.some((p) => s.domain === p.domain && s.key === p.key),
      );
    } else if (topic) {
      candidates = candidates.filter((s) => s.domain === topic.domain);
    }

    if (modality && modality !== 'unsure' && candidates.length > 1) {
      const modalityHint = modality.replace('_consultation', '');
      const narrowed = candidates.filter((s) => s.key.includes(modalityHint));
      if (narrowed.length > 0) {
        candidates = narrowed;
      }
    }
    return candidates;
  }

  private parseGeoRestriction(
    rawDecrypted: string,
    catalogKey: string | null,
  ): { allowed: string[]; blocked: string[] } {
    const allowed: string[] = [];
    const blocked: string[] = [];
    const trimmed = rawDecrypted.trim();

    if (catalogKey && /^country_[a-z]{2}$/i.test(catalogKey)) {
      allowed.push(catalogKey.slice(8).toUpperCase());
    }

    if (trimmed.startsWith('{')) {
      try {
        const parsed = JSON.parse(trimmed) as Record<string, unknown>;
        if (Array.isArray(parsed.allowed_countries)) {
          for (const c of parsed.allowed_countries) {
            if (typeof c === 'string' && /^[a-z]{2}$/i.test(c.trim())) {
              allowed.push(c.trim().toUpperCase());
            }
          }
        }
        if (Array.isArray(parsed.countries)) {
          for (const c of parsed.countries) {
            if (typeof c === 'string' && /^[a-z]{2}$/i.test(c.trim())) {
              allowed.push(c.trim().toUpperCase());
            }
          }
        }
        if (
          typeof parsed.country_code === 'string' &&
          /^[a-z]{2}$/i.test(parsed.country_code.trim())
        ) {
          allowed.push(parsed.country_code.trim().toUpperCase());
        }
        if (
          typeof parsed.country === 'string' &&
          /^[a-z]{2}$/i.test(parsed.country.trim())
        ) {
          allowed.push(parsed.country.trim().toUpperCase());
        }
        if (Array.isArray(parsed.blocked_countries)) {
          for (const c of parsed.blocked_countries) {
            if (typeof c === 'string' && /^[a-z]{2}$/i.test(c.trim())) {
              blocked.push(c.trim().toUpperCase());
            }
          }
        }
      } catch {
        // Not JSON; fall through to token checks
      }
    } else if (/^[A-Za-z]{2}$/.test(trimmed)) {
      allowed.push(trimmed.toUpperCase());
    } else {
      const allowMatch = trimmed.match(
        /(?:ALLOWED_COUNTRIES|ONLY):([A-Za-z, ]+)/i,
      );
      if (allowMatch) {
        for (const token of allowMatch[1].split(',')) {
          const code = token.trim().toUpperCase();
          if (/^[A-Z]{2}$/.test(code)) allowed.push(code);
        }
      }
      const blockMatch = trimmed.match(/(?:BLOCKED|EXCLUDE):([A-Za-z, ]+)/i);
      if (blockMatch) {
        for (const token of blockMatch[1].split(',')) {
          const code = token.trim().toUpperCase();
          if (/^[A-Z]{2}$/.test(code)) blocked.push(code);
        }
      }
    }

    return { allowed, blocked };
  }

  private async evaluateProviderPhase1ClaimsWithin(
    svc: EntityManager,
    providerUserId: string,
    topic: ServiceTopic | null,
    physicalCountry?: string,
  ): Promise<{ specialtyOk: boolean; countryOk: boolean }> {
    const claims = await svc.query<
      Array<{
        dimension: string;
        catalog_entry_id: string | null;
        value_encrypted: string;
        catalog_key: string | null;
        catalog_kind: string | null;
        catalog_parent_id: string | null;
      }>
    >(
      `SELECT c.dimension,
              c.catalog_entry_id,
              c.value_encrypted,
              cat.key AS catalog_key,
              cat.kind AS catalog_kind,
              cat.parent_id AS catalog_parent_id
       FROM user_profiles.provider_claims c
       JOIN user_profiles.provider_applications a ON a.application_id = c.application_id
       LEFT JOIN user_profiles.provider_catalog cat
         ON cat.entry_id = c.catalog_entry_id
        AND cat.version = c.catalog_version
        AND cat.status = 'active'
       WHERE c.user_id = $1
         AND a.eligibility_status = 'active'
         AND a.approved_revision IS NOT NULL
         AND c.revision = a.approved_revision
         AND (
           (
             c.status = 'verified'
             AND c.valid_from <= now()
             AND (c.expires_at IS NULL OR c.expires_at > now())
           )
           OR (
             c.dimension IN ('practice_location', 'declared_area')
             AND c.status = 'self_declared'
             AND (c.valid_from IS NULL OR c.valid_from <= now())
             AND (c.expires_at IS NULL OR c.expires_at > now())
           )
         )`,
      [providerUserId],
    );

    let specialtyOk = true;
    if (topic?.specialty_entry_id) {
      specialtyOk = claims.some(
        (c) =>
          c.catalog_entry_id === topic.specialty_entry_id ||
          c.catalog_parent_id === topic.specialty_entry_id,
      );
    }

    const rules = topic?.eligibility_rules ?? {};
    const requiredCatalogIds = Array.isArray(rules.required_catalog_entry_ids)
      ? rules.required_catalog_entry_ids.filter(
          (x): x is string => typeof x === 'string',
        )
      : [];
    const requiredSpecialtyKeys = Array.isArray(rules.required_specialty_keys)
      ? rules.required_specialty_keys.filter(
          (x): x is string => typeof x === 'string',
        )
      : [];
    const requiredQualificationKeys = Array.isArray(
      rules.required_qualification_keys,
    )
      ? rules.required_qualification_keys.filter(
          (x): x is string => typeof x === 'string',
        )
      : [];

    if (
      specialtyOk &&
      requiredCatalogIds.some(
        (id) => !claims.some((c) => c.catalog_entry_id === id && c.catalog_key),
      )
    ) {
      specialtyOk = false;
    }
    if (
      specialtyOk &&
      requiredSpecialtyKeys.some(
        (k) =>
          !claims.some(
            (c) =>
              c.catalog_key === k &&
              (c.dimension === 'specialty' || c.dimension === 'subspecialty'),
          ),
      )
    ) {
      specialtyOk = false;
    }
    if (
      specialtyOk &&
      requiredQualificationKeys.some(
        (k) =>
          !claims.some(
            (c) => c.catalog_key === k && c.dimension === 'qualification',
          ),
      )
    ) {
      specialtyOk = false;
    }

    let countryOk = true;
    if (physicalCountry) {
      const geoAllowed = new Set<string>();
      const geoBlocked = new Set<string>();
      for (const c of claims) {
        if (
          c.dimension !== 'practice_location' &&
          c.dimension !== 'declared_area'
        ) {
          continue;
        }
        try {
          const decrypted = this.encryption.decrypt(c.value_encrypted);
          const parsed = this.parseGeoRestriction(decrypted, c.catalog_key);
          for (const a of parsed.allowed) geoAllowed.add(a);
          for (const b of parsed.blocked) geoBlocked.add(b);
        } catch {
          // Non-decryptable legacy test claim ignored safely
        }
      }
      if (geoBlocked.has(physicalCountry)) {
        countryOk = false;
      } else if (geoAllowed.size > 0 && !geoAllowed.has(physicalCountry)) {
        countryOk = false;
      }
    }

    return { specialtyOk, countryOk };
  }

  private async resolveActiveServiceType(
    manager: EntityManager,
    explicitKey: string | undefined,
    topic: ServiceTopic | null,
    fallbackDomain: string,
  ): Promise<ServiceTypeConfig> {
    const repo = manager.getRepository(ServiceTypeConfig);
    if (explicitKey) {
      const [explicitDomain, explicitBareKey] = explicitKey.includes('/')
        ? explicitKey.split('/', 2)
        : [undefined, explicitKey];
      const found = await repo.findOne({
        where: {
          key: explicitBareKey,
          ...(explicitDomain
            ? { domain: explicitDomain as ServiceTypeConfig['domain'] }
            : {}),
          active: true,
        },
      });
      if (found) return found;
      throw new ConflictException(`SERVICE_TYPE_NOT_ACTIVE:${explicitKey}`);
    }
    if (topic?.service_type_keys?.length) {
      for (const raw of topic.service_type_keys) {
        const [d, k] = raw.includes('/')
          ? raw.split('/', 2)
          : [topic.domain, raw];
        const found = await repo.findOne({
          where: {
            domain: d as ServiceTypeConfig['domain'],
            key: k,
            active: true,
          },
        });
        if (found) return found;
      }
      throw new ConflictException(
        `SERVICE_TYPE_NOT_ACTIVE:${topic.service_type_keys.join(',')}`,
      );
    }
    const targetDomain = topic?.domain ?? fallbackDomain;
    const byDomain = await repo.findOne({
      where: {
        domain: targetDomain as ServiceTypeConfig['domain'],
        active: true,
      },
    });
    if (byDomain) return byDomain;
    throw new ConflictException(
      `SERVICE_TYPE_NOT_ACTIVE_FOR_DOMAIN:${targetDomain}`,
    );
  }
}
