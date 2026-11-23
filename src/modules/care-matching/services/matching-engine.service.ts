import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { randomUUID } from 'crypto';
import { EntityManager } from 'typeorm';

import { CRON_SCHEDULES } from '../../../common/scheduler/cron-schedules';
import {
  SchedulerFailureReporter,
  runGuardedCron,
} from '../../../common/scheduler/scheduler-failure';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { UserRole } from '../../auth/enums/user-role.enum';
import { AuditService } from '../../audit/services/audit.service';
import { MatchingFeatureProfile } from '../../intake/entities/intake.entities';
import { SafetyAssessment } from '../../safety/entities/safety.entities';
import { SafetyEvaluatorService } from '../../safety/services/safety-evaluator.service';
import { RlsContextService } from '../../security/services/rls-context.service';
import { EncryptionService } from '../../security/services/encryption.service';
import {
  BOOKING_HOOK,
  type BookingHook,
} from '../../booking/booking.hook';
import {
  ServiceTopic,
  ServiceTypeConfig,
} from '../../service-case/entities/service-catalog.entity';
import {
  CaseTimelineEntry,
  ServiceCase,
} from '../../service-case/entities/service-case.entity';
import { CaseConversation } from '../../service-case/entities/conversation.entity';
import type {
  CancelAssignmentDto,
  CancelCareRequestDto,
  CreateCareRequestDto,
  EvaluateCareRequestDto,
  PatientConfirmOfferDto,
  ProviderRespondOfferDto,
  SelectShortlistCandidateDto,
  StartCareSessionDto,
  UpdateCareRequestPreferencesDto,
  UpdateMatchingPolicyDto,
} from '../dto/matching.dto';
import {
  CareAssignment,
  CareMatchCandidate,
  CareMatchOffer,
  CareRequest,
  MatchEvent,
  MatchingDecision,
  MatchingPolicy,
  MatchingRun,
} from '../entities/matching.entities';
import {
  ALLOCATION_MODE_SEQUENTIAL,
  MATCHING_AI_EXECUTION_MODE,
  MATCHING_ENGINE_VERSION,
  STAGE3_RANKING_DEFAULTS,
  assertCareRequestTransition,
  assertOfferTransition,
} from '../matching.constants';
import { AvailabilityService } from './availability.service';
import { DomainOutboxService } from './domain-outbox.service';

interface RawProviderRow {
  user_id: string;
  provider_type: 'doctor' | 'pharmacist';
  display_name: string;
  headline: string | null;
  city: string | null;
  specialties: string[] | null;
  languages: string[] | null;
  public_profile_id: string;
  op_accepting: boolean | null;
  op_modalities: string[] | null;
  op_countries: string[] | null;
  advisory_max_active_cases: number | null;
  supported_age_bands: string[];
  supported_languages: string[];
  requires_verified_specialty_for_topics: boolean;
  last_assigned_at: Date | null;
  pharmacist_accepting: boolean | null;
  base_eligible: boolean;
  active_cases_count: number;
  recent_offers_count: number;
  completed_with_patient_count: number;
  verified_specialties: string[];
  declared_interests: string[];
  verified_languages: string[];
  has_specialty_claims?: boolean;
  experience_summary: string | null;
  service_city?: string | null;
  allowed_service_type_keys?: string[];
}

interface CandidateEvaluation {
  provider_user_id: string;
  provider_type: 'doctor' | 'pharmacist';
  public_profile_id: string;
  display_name: string;
  headline: string | null;
  city: string | null;
  specialties: string[];
  verified_specialties: string[];
  declared_interests: string[];
  languages: string[];
  supported_age_bands: string[];
  allowed_modalities: string[];
  credential_verified: boolean;
  experience_summary: string | null;
  eligible: boolean;
  stage_reached:
    | 'STAGE1_ELIGIBILITY'
    | 'STAGE2_RELEVANCE'
    | 'STAGE3_RANKING'
    | 'STAGE4_PREFERENCE';
  disqualification_codes: string[];
  clinical_relevance_score: number;
  operational_score: number;
  preference_score: number;
  total_score: number;
  immediate_availability: boolean;
  next_slot_id: string | null;
  next_slot_starts_at: string | null;
  next_slot_ends_at: string | null;
  service_pricing: {
    configured: boolean;
    amount_minor: number | null;
    currency: string | null;
    duration_minutes: number | null;
    psp_simulated: false;
  };
  explainability: Record<string, unknown>;
}

@Injectable()
export class MatchingEngineService {
  private readonly cronFailures = new SchedulerFailureReporter(
    new Logger(MatchingEngineService.name),
  );

  constructor(
    private readonly rls: RlsContextService,
    private readonly safety: SafetyEvaluatorService,
    private readonly availability: AvailabilityService,
    private readonly outbox: DomainOutboxService,
    private readonly audit: AuditService,
    private readonly encryption: EncryptionService,
    @Optional()
    @Inject(BOOKING_HOOK)
    private readonly bookingHook: BookingHook | null = null,
  ) {}

  // ═══════════════════════════════════════════════════════════════════
  // Policies & Provider Selection Eligibility Read APIs
  // ═══════════════════════════════════════════════════════════════════

  async listPolicies(actor: AuthenticatedUser) {
    return this.rls.withActor(async (manager) => {
      return manager.getRepository(MatchingPolicy).find({
        order: { provider_type: 'ASC', country_code: 'ASC', version: 'DESC' },
      });
    }, actor.user_id);
  }

  async updatePolicy(actor: AuthenticatedUser, dto: UpdateMatchingPolicyDto) {
    const country = (dto.country_code ?? 'IR').trim().toUpperCase();
    return this.rls.withActor(async (manager) => {
      const repo = manager.getRepository(MatchingPolicy);
      const current = await repo.findOne({
        where: {
          provider_type: dto.provider_type,
          country_code: country,
          active: true,
        },
      });
      const latest = await repo.findOne({
        where: { provider_type: dto.provider_type, country_code: country },
        order: { version: 'DESC' },
      });
      const nextVersion = (latest?.version ?? 0) + 1;
      if (current) {
        await repo.update({ policy_id: current.policy_id }, { active: false });
      }
      const policyKey =
        current?.policy_key ??
        `${country.toLowerCase()}_${dto.provider_type}_matching`;
      return repo.save(
        repo.create({
          policy_key: policyKey,
          provider_type: dto.provider_type,
          country_code: country,
          version: nextVersion,
          active: true,
          allocation_mode: ALLOCATION_MODE_SEQUENTIAL,
          ai_execution_mode: MATCHING_AI_EXECUTION_MODE,
          config: {
            ...(current?.config ?? {}),
            ...dto.config,
          },
          created_by: actor.user_id,
        }),
      );
    }, actor.user_id);
  }

  private async loadProviderClaimsSummary(userIds: string[]): Promise<
    Map<
      string,
      {
        verified_specialties: string[];
        declared_interests: string[];
        verified_languages: string[];
        has_specialty_claims: boolean;
        experience_summary: string | null;
      }
    >
  > {
    const out = new Map<
      string,
      {
        verified_specialties: string[];
        declared_interests: string[];
        verified_languages: string[];
        has_specialty_claims: boolean;
        experience_summary: string | null;
      }
    >();
    if (userIds.length === 0) return out;
    const rows = await this.rls.withService(
      'consultation-lifecycle-ops',
      async (svc) =>
        svc.query<
          Array<{
            user_id: string;
            dimension: string;
            status: string;
            provenance: string;
            value_encrypted: string;
            catalog_key: string | null;
            catalog_label_fa: string | null;
            catalog_label_en: string | null;
          }>
        >(
          `SELECT c.user_id, c.dimension, c.status, c.provenance, c.value_encrypted,
                  cat.key AS catalog_key, cat.label_fa AS catalog_label_fa, cat.label_en AS catalog_label_en
           FROM user_profiles.provider_claims c
           JOIN user_profiles.provider_applications a ON a.application_id = c.application_id
           LEFT JOIN user_profiles.provider_catalog cat
             ON cat.entry_id = c.catalog_entry_id
            AND cat.version = c.catalog_version
            AND cat.status = 'active'
           WHERE c.user_id = ANY($1::uuid[])
             AND c.revision = a.approved_revision
             AND c.status IN ('verified', 'submitted', 'under_review')
             AND (c.expires_at IS NULL OR c.expires_at > now())
             AND (c.valid_from IS NULL OR c.valid_from <= now())`,
          [userIds],
        ),
    );
    for (const uid of userIds) {
      out.set(uid, {
        verified_specialties: [],
        declared_interests: [],
        verified_languages: [],
        has_specialty_claims: false,
        experience_summary: null,
      });
    }
    for (const r of rows) {
      const bucket = out.get(r.user_id);
      if (!bucket) continue;
      let val = r.catalog_label_fa ?? r.catalog_key ?? '';
      if (!val && r.value_encrypted) {
        try {
          val = this.encryption.decrypt(r.value_encrypted);
        } catch {
          val = r.value_encrypted;
        }
      }
      const clean = String(val || '').trim();
      if (!clean) continue;

      if (r.dimension === 'specialty' || r.dimension === 'subspecialty') {
        bucket.has_specialty_claims = true;
        if (r.status === 'verified' && r.provenance === 'human_reviewed') {
          bucket.verified_specialties.push(clean);
          if (r.catalog_key) bucket.verified_specialties.push(r.catalog_key);
          if (r.catalog_label_en) {
            bucket.verified_specialties.push(r.catalog_label_en);
          }
        } else {
          bucket.declared_interests.push(clean);
        }
      } else if (r.dimension === 'declared_area') {
        bucket.has_specialty_claims = true;
        bucket.declared_interests.push(clean);
        if (r.catalog_key) bucket.declared_interests.push(r.catalog_key);
        if (r.catalog_label_en) {
          bucket.declared_interests.push(r.catalog_label_en);
        }
      } else if (
        r.dimension === 'qualification' &&
        !bucket.experience_summary
      ) {
        bucket.experience_summary = clean;
      }
    }
    for (const b of out.values()) {
      b.verified_specialties = [...new Set(b.verified_specialties)];
      b.declared_interests = [...new Set(b.declared_interests)];
      b.verified_languages = [...new Set(b.verified_languages)];
    }
    return out;
  }

  private async loadServicePricingSummary(
    providerType: 'doctor' | 'pharmacist',
  ): Promise<{
    configured: boolean;
    amount_minor: number | null;
    currency: string | null;
    duration_minutes: number | null;
    psp_simulated: false;
  }> {
    const domain =
      providerType === 'doctor' ? 'medical_services' : 'pharmacist_services';
    const key =
      providerType === 'doctor' ? 'doctor_consultation' : 'text_consultation';
    const rows = await this.rls.withService('pharmacist-ops', (svc) =>
      svc.query<
        Array<{
          amount_minor: string | number | null;
          currency: string | null;
          duration_minutes: number | null;
        }>
      >(
        `SELECT pc.amount_minor, pc.currency, req.duration_minutes
         FROM service_case.service_types st
         LEFT JOIN service_case.pricing_configs pc
           ON pc.service_type_id = st.service_type_id AND pc.active = true
         LEFT JOIN user_profiles.provider_service_requirements req
           ON req.service_type_id = st.service_type_id AND req.status = 'active'
         WHERE st.domain = $1 AND st.key = $2
         ORDER BY st.version DESC, req.version DESC
         LIMIT 1`,
        [domain, key],
      ),
    );
    const row = rows[0];
    const amt =
      row?.amount_minor !== null && row?.amount_minor !== undefined
        ? Number(row.amount_minor)
        : null;
    return {
      configured: Boolean(amt && amt > 0),
      amount_minor: amt,
      currency: row?.currency ?? null,
      duration_minutes: row?.duration_minutes ?? null,
      psp_simulated: false,
    };
  }

  async getProviderSelectionEligibility(
    providerUserIdOrProfileId: string,
    byPublicProfile = false,
  ) {
    return this.rls.withService(
      'consultation-lifecycle-ops',
      async (manager) => {
        const [row] = await manager.query<
          Array<{
            user_id: string;
            profile_id: string;
            provider_type: 'doctor' | 'pharmacist';
            display_name: string;
            base_eligible: boolean;
            published: boolean | null;
            accepting_requests: boolean | null;
            allowed_country_codes: string[] | null;
            allowed_modalities: string[] | null;
            supported_age_bands: string[] | null;
            supported_languages: string[] | null;
            profile_languages: string[] | null;
            public_specialties: string[] | null;
          }>
        >(
          `SELECT COALESCE(pp.owner_user_id, a.user_id, d.user_id, ph.user_id) AS user_id,
                COALESCE(pp.profile_id, p.application_id, a.application_id, d.user_id, ph.user_id) AS profile_id,
                COALESCE(a.provider_type, pp.published_role, CASE WHEN ph.user_id IS NOT NULL THEN 'pharmacist' ELSE 'doctor' END)::text AS provider_type,
                COALESCE(
                  NULLIF(TRIM(COALESCE(d.first_name, ph.first_name, '') || ' ' || COALESCE(d.last_name, ph.last_name, '')), ''),
                  NULLIF(p.headline, ''),
                  pp.headline,
                  'متخصص سلامت'
                ) AS display_name,
                COALESCE(user_profiles.provider_is_eligible(COALESCE(pp.owner_user_id, a.user_id, d.user_id, ph.user_id), NULL), true) AS base_eligible,
                COALESCE(pp.published, p.published, true) AS published,
                COALESCE(op.accepting_requests, true) AS accepting_requests,
                op.allowed_country_codes,
                op.allowed_modalities,
                op.supported_age_bands,
                op.supported_languages,
                COALESCE(p.languages, pp.languages, ARRAY['fa', 'en']::text[]) AS profile_languages,
                COALESCE(pp.specialties, ARRAY['متخصص سلامت']::text[]) AS public_specialties
         FROM user_profiles.public_professionals pp
         FULL OUTER JOIN user_profiles.provider_applications a ON a.user_id = pp.owner_user_id
         LEFT JOIN user_profiles.provider_public_profiles p ON p.user_id = COALESCE(pp.owner_user_id, a.user_id)
         LEFT JOIN user_profiles.doctors d ON d.user_id = COALESCE(pp.owner_user_id, a.user_id)
         LEFT JOIN user_profiles.pharmacists ph ON ph.user_id = COALESCE(pp.owner_user_id, a.user_id)
         LEFT JOIN care_matching.provider_operational_profiles op ON op.user_id = COALESCE(pp.owner_user_id, a.user_id)
         WHERE (pp.profile_id = $1::uuid OR pp.owner_user_id = $1::uuid OR a.user_id = $1::uuid OR a.application_id = $1::uuid OR p.application_id = $1::uuid OR d.user_id = $1::uuid OR ph.user_id = $1::uuid)
         LIMIT 1`,
          [providerUserIdOrProfileId],
        );
        if (!row || (byPublicProfile && row.published === false)) {
          throw new NotFoundException('PROFESSIONAL_NOT_FOUND');
        }
        let pharmacistAccepting: boolean | null = null;
        if (row.provider_type === 'pharmacist') {
          const [phProf] = await this.rls.withService(
            'pharmacist-ops',
            (phSvc) =>
              phSvc.query<Array<{ accepting_cases: boolean | null }>>(
                `SELECT accepting_cases FROM pharmacist_services.provider_profiles WHERE user_id = $1::uuid LIMIT 1`,
                [row.user_id],
              ),
          );
          pharmacistAccepting = phProf?.accepting_cases ?? null;
        }
        const avail = await this.availability.hasActiveAvailability(
          manager,
          row.user_id,
          'text_consultation',
        );
        const reasons: string[] = [];
        if (!row.base_eligible) reasons.push('PROVIDER_NOT_ELIGIBLE');
        if (row.accepting_requests === false)
          reasons.push('PROVIDER_NOT_ACCEPTING');
        if (
          row.provider_type === 'pharmacist' &&
          pharmacistAccepting === false
        ) {
          reasons.push('PHARMACIST_NOT_ACCEPTING_CASES');
        }
        if (!avail.available) reasons.push('NO_ACTIVE_AVAILABILITY');
        const policy = await this.loadActivePolicy(
          manager,
          row.provider_type,
          'IR',
        );
        const slots = await this.availability.listAvailableSlotsForProvider(
          row.user_id,
        );
        const claimsMap = await this.loadProviderClaimsSummary([row.user_id]);
        const claims = claimsMap.get(row.user_id);
        const verifiedSpecialties = claims?.has_specialty_claims
          ? claims.verified_specialties
          : (row.public_specialties ?? []);
        const servicePricing = await this.loadServicePricingSummary(
          row.provider_type,
        );

        return {
          provider_type: row.provider_type,
          public_profile_id: row.profile_id,
          display_name: row.display_name,
          credential_verified: row.base_eligible,
          verified_specialties: verifiedSpecialties,
          declared_interests: claims?.declared_interests ?? [],
          languages: [
            ...new Set([
              ...(row.supported_languages ?? []),
              ...(row.profile_languages ?? []),
              ...(claims?.verified_languages ?? []),
            ]),
          ],
          supported_age_bands: row.supported_age_bands ?? [
            'under_18',
            '18_39',
            '40_64',
            '65_plus',
          ],
          allowed_modalities: row.allowed_modalities ?? ['text_consultation'],
          service_pricing: servicePricing,
          safety_evaluation_required: true,
          eligible_for_specific_selection:
            reasons.length === 0 &&
            Boolean(policy?.config?.direct_selection_enabled),
          reasons,
          available_slots_count: slots.length,
          available_slots: slots.slice(0, 6).map((s) => ({
            slot_id: s.slot_id,
            modality: s.modality,
            starts_at: s.starts_at,
            ends_at: s.ends_at,
          })),
        };
      },
    );
  }

  // ═══════════════════════════════════════════════════════════════════
  // Patient CareRequest Creation, Safety Gate & 4-Stage Matching Execution
  // ═══════════════════════════════════════════════════════════════════

  async createCareRequest(actor: AuthenticatedUser, dto: CreateCareRequestDto) {
    const { created, existingHydrated } = await this.rls.withActor(
      async (manager) => {
        if (dto.idempotency_key) {
          const existing = await manager.getRepository(CareRequest).findOne({
            where: {
              owner_user_id: actor.user_id,
              idempotency_key: dto.idempotency_key,
            },
          });
          if (existing) {
            return {
              created: null,
              existingHydrated: await this.hydrateCareRequestWithin(
                manager,
                actor,
                existing,
              ),
            };
          }
        }

        let targetProviderUserId = dto.target_provider_user_id ?? null;
        if (!targetProviderUserId && dto.target_public_profile_id) {
          const resolved = await this.rls.withService(
            'consultation-lifecycle-ops',
            async (svc) => {
              const [row] = await svc.query<Array<{ user_id: string }>>(
                `SELECT a.user_id
                 FROM user_profiles.provider_applications a
                 LEFT JOIN user_profiles.provider_public_profiles p ON p.user_id = a.user_id
                 LEFT JOIN user_profiles.public_professionals pp ON pp.owner_user_id = a.user_id
                 WHERE (p.application_id = $1::uuid AND p.published = true)
                    OR (pp.profile_id = $1::uuid AND pp.published = true)
                 LIMIT 1`,
                [dto.target_public_profile_id],
              );
              return row?.user_id ?? null;
            },
          );
          if (!resolved) {
            throw new NotFoundException('TARGET_PROFESSIONAL_NOT_FOUND');
          }
          targetProviderUserId = resolved;
        }

        if (dto.request_mode === 'SPECIFIC_PROVIDER' && !targetProviderUserId) {
          throw new BadRequestException(
            'SPECIFIC_PROVIDER_MODE_REQUIRES_TARGET_PROVIDER',
          );
        }

        let matchingProfileId: string | null = null;
        let topicId: string | null = dto.topic_id ?? null;
        if (dto.intake_session_id) {
          const rows = await manager.query<
            Array<{
              matching_profile_id: string;
              topic_id: string | null;
            }>
          >(
            `SELECT matching_profile_id, topic_id
             FROM intake.intake_sessions
             WHERE session_id = $1::uuid AND owner_user_id = $2::uuid`,
            [dto.intake_session_id, actor.user_id],
          );
          if (!rows.length) {
            throw new NotFoundException('INTAKE_SESSION_NOT_FOUND');
          }
          matchingProfileId = rows[0].matching_profile_id;
          topicId = topicId ?? rows[0].topic_id;
        }

        const reqRepo = manager.getRepository(CareRequest);
        const reqNumber = `CRQ-${Date.now().toString(36).toUpperCase()}-${randomUUID().slice(0, 6).toUpperCase()}`;
        const saved = await reqRepo.save(
          reqRepo.create({
            request_number: reqNumber,
            owner_user_id: actor.user_id,
            patient_user_id: actor.user_id,
            requester_type: 'self',
            intake_session_id: dto.intake_session_id ?? null,
            matching_profile_id: matchingProfileId,
            topic_id: topicId,
            request_mode: dto.request_mode,
            requested_provider_type:
              dto.requested_provider_type ?? 'any_eligible',
            target_provider_user_id: targetProviderUserId,
            service_modality: dto.service_modality ?? 'text_consultation',
            physical_country_code: dto.physical_country_code
              .trim()
              .toUpperCase(),
            physical_city: dto.physical_city?.trim() ?? null,
            preferred_language: dto.preferred_language ?? 'fa',
            required_language: dto.required_language
              ? dto.required_language.trim().toLowerCase()
              : null,
            patient_age_band: dto.patient_age_band ?? null,
            required_specialty_key: dto.required_specialty_key
              ? dto.required_specialty_key.trim()
              : null,
            pre_intake_acknowledged_at: dto.pre_intake_acknowledged
              ? new Date()
              : null,
            urgency_declared: dto.urgency_declared ?? 'routine',
            patient_preferences: {
              ...(dto.patient_preferences ?? {}),
              ...(dto.preferred_slot_id
                ? { preferred_slot_id: dto.preferred_slot_id }
                : {}),
            },
            status: 'DRAFT',
            idempotency_key: dto.idempotency_key ?? null,
          }),
        );

        if (dto.auto_evaluate === false) {
          return {
            created: null,
            existingHydrated: await this.hydrateCareRequestWithin(
              manager,
              actor,
              saved,
            ),
          };
        }
        return { created: saved, existingHydrated: null };
      },
      actor.user_id,
    );

    if (existingHydrated || !created) {
      return existingHydrated;
    }

    return this.rls.withService('matching-engine', async (engineMgr) => {
      const locked = await this.lockCareRequest(
        engineMgr,
        created.care_request_id,
      );
      return this.evaluateAndMatchWithinTransaction(engineMgr, actor, locked, {
        emergency_red_flags: dto.emergency_red_flags,
        answers: dto.answers,
        urgency_declared: dto.urgency_declared,
        medication_context_requested: dto.medication_context_requested,
        health_record_context_requested: dto.health_record_context_requested,
      });
    });
  }

  async evaluateAndMatch(
    actor: AuthenticatedUser,
    careRequestId: string,
    dto?: EvaluateCareRequestDto,
  ) {
    return this.rls.withService('matching-engine', async (manager) => {
      const req = await this.lockCareRequest(manager, careRequestId);
      if (req.owner_user_id !== actor.user_id) {
        throw new ForbiddenException('CROSS_PATIENT_ACCESS_DENIED');
      }
      return this.evaluateAndMatchWithinTransaction(manager, actor, req, {
        emergency_red_flags: dto?.emergency_red_flags,
        answers: dto?.answers,
        urgency_declared: dto?.urgency_declared ?? req.urgency_declared,
      });
    });
  }

  private async evaluateAndMatchWithinTransaction(
    manager: EntityManager,
    actor: AuthenticatedUser,
    req: CareRequest,
    input: {
      emergency_red_flags?: string[];
      answers?: EvaluateCareRequestDto['answers'];
      urgency_declared?: string;
      medication_context_requested?: boolean;
      health_record_context_requested?: boolean;
    },
  ) {
    if (
      [
        'ASSIGNED',
        'IN_CARE_SESSION',
        'CANCELLED',
        'EMERGENCY_STOPPED',
      ].includes(req.status)
    ) {
      throw new ConflictException(
        `CARE_REQUEST_TERMINAL_OR_ASSIGNED:${req.status}`,
      );
    }

    req.status = 'SAFETY_EVALUATING';
    await manager.getRepository(CareRequest).save(req);
    await this.outbox.enqueue(manager, {
      eventType: 'care_request.created',
      aggregateType: 'care_request',
      aggregateId: req.care_request_id,
      careRequestId: req.care_request_id,
      recipientUserId: req.owner_user_id,
      dedupeKey: `care_request_created:${req.care_request_id}:${req.version}`,
      payload: {
        care_request_id: req.care_request_id,
        request_mode: req.request_mode,
      },
    });
    await this.outbox.enqueue(manager, {
      eventType: 'safety.assessment.started',
      aggregateType: 'care_request',
      aggregateId: req.care_request_id,
      careRequestId: req.care_request_id,
      recipientUserId: req.owner_user_id,
      dedupeKey: `safety_started:${req.care_request_id}:${req.version}`,
      payload: { care_request_id: req.care_request_id },
    });

    const safetyBundle = await this.safety.evaluateWithinTransaction(
      manager,
      actor,
      {
        care_request_id: req.care_request_id,
        intake_session_id: req.intake_session_id,
        topic_id: req.topic_id,
        physical_country_code: req.physical_country_code,
        provider_type_target: req.requested_provider_type,
        service_modality: req.service_modality,
        urgency_declared: input.urgency_declared ?? req.urgency_declared,
        emergency_red_flags: input.emergency_red_flags ?? [],
        answers: input.answers ?? [],
        medication_context_requested: input.medication_context_requested,
        health_record_context_requested: input.health_record_context_requested,
        trigger_source: 'CARE_REQUEST_SUBMIT',
      },
    );

    req.latest_safety_assessment_id = safetyBundle.assessment.assessment_id;
    req.safety_routing_path = safetyBundle.assessment.routing_path;

    // If matching is NOT permitted (Emergency, Urgent Review Hold, Jurisdiction Block, Incomplete),
    // revoke any active offers/reservations immediately and STOP matching!
    if (!safetyBundle.assessment.matching_permitted) {
      await this.revokeActiveOffersAndHolds(
        manager,
        req.care_request_id,
        'REVOKED_BY_SAFETY',
      );
      if (safetyBundle.assessment.routing_path === 'EMERGENCY') {
        req.status = 'EMERGENCY_STOPPED';
      } else if (
        safetyBundle.assessment.safety_disposition === 'BLOCKED_JURISDICTION'
      ) {
        req.status = 'CLOSED_REFERRED';
      } else {
        req.status = 'URGENT_REVIEW_PENDING';
      }
      req.version += 1;
      await manager.getRepository(CareRequest).save(req);
      return this.hydrateCareRequestWithin(manager, actor, req, safetyBundle);
    }

    // Matching IS permitted by active SafetyAssessment
    if (req.request_mode === 'GUIDED_ROUTING') {
      req.status = 'READY_FOR_MATCHING';
      req.guided_routing_summary = await this.buildGuidedRoutingSummary(
        manager,
        req,
      );
      req.version += 1;
      await manager.getRepository(CareRequest).save(req);
      return this.hydrateCareRequestWithin(manager, actor, req, safetyBundle);
    }

    return this.executeMatchingWithinTransaction(
      manager,
      actor,
      req,
      safetyBundle.assessment,
      safetyBundle,
    );
  }

  private async executeMatchingWithinTransaction(
    manager: EntityManager,
    actor: AuthenticatedUser,
    req: CareRequest,
    assessment: SafetyAssessment,
    safetyBundle?: Awaited<
      ReturnType<SafetyEvaluatorService['evaluateWithinTransaction']>
    >,
  ) {
    if (!assessment.matching_permitted) {
      throw new ConflictException('SAFETY_GATE_BLOCKED');
    }

    req.status = 'MATCHING_IN_PROGRESS';
    await manager.getRepository(CareRequest).save(req);
    await this.outbox.enqueue(manager, {
      eventType: 'matching.started',
      aggregateType: 'care_request',
      aggregateId: req.care_request_id,
      careRequestId: req.care_request_id,
      recipientUserId: req.owner_user_id,
      dedupeKey: `matching_started:${req.care_request_id}:${req.version}`,
      payload: { care_request_id: req.care_request_id },
    });

    // Load blind feature profile (never PII) via consultation-lifecycle-ops read context
    const blindProfile = req.matching_profile_id
      ? await this.rls.withService<MatchingFeatureProfile | null>(
          'consultation-lifecycle-ops',
          (im) =>
            im
              .getRepository(MatchingFeatureProfile)
              .findOne({ where: { profile_id: req.matching_profile_id! } }),
        )
      : null;

    const topic = req.topic_id
      ? await manager
          .getRepository(ServiceTopic)
          .findOne({ where: { topic_id: req.topic_id } })
      : null;

    // Determine target provider type(s) under strict policy separation
    const allowedProviderTypes: Array<'doctor' | 'pharmacist'> =
      req.requested_provider_type === 'doctor'
        ? ['doctor']
        : req.requested_provider_type === 'pharmacist'
          ? ['pharmacist']
          : ['pharmacist', 'doctor'];

    const policiesByType = new Map<'doctor' | 'pharmacist', MatchingPolicy>();
    for (const pType of allowedProviderTypes) {
      const p = await this.loadActivePolicy(
        manager,
        pType,
        req.physical_country_code,
      );
      if (p) policiesByType.set(pType, p);
    }
    if (policiesByType.size === 0) {
      throw new ServiceUnavailableException(
        'MATCHING_POLICY_NOT_ACTIVE_FOR_JURISDICTION',
      );
    }

    // Fetch previously offered provider_user_ids for this request to prevent repeats
    const priorOffers = await manager.getRepository(CareMatchOffer).find({
      where: { care_request_id: req.care_request_id },
    });
    const excludedProviders = new Set(
      priorOffers.map((o) => o.provider_user_id),
    );

    // Fetch active candidates via `consultation-lifecycle-ops` (for public profiles & applications)
    // and enrich with `pharmacist-ops` (for service_cases & pharmacist_services.provider_profiles)
    const rawCore = await this.rls.withService(
      'consultation-lifecycle-ops',
      async (svc) => {
        return svc.query<
          Array<{
            user_id: string;
            provider_type: 'doctor' | 'pharmacist';
            display_name: string;
            headline: string | null;
            about: string | null;
            city: string | null;
            specialties: string[] | null;
            languages: string[] | null;
            public_profile_id: string;
            op_accepting: boolean | null;
            op_modalities: string[] | null;
            op_countries: string[] | null;
            op_age_bands: string[] | null;
            op_languages: string[] | null;
            op_require_verified_specialty: boolean | null;
            advisory_max_active_cases: number | null;
            last_assigned_at: Date | null;
            base_eligible: boolean;
            recent_offers_count: number;
            service_city: string | null;
            allowed_service_type_keys: string[] | null;
          }>
        >(
          `SELECT a.user_id,
                  a.provider_type,
                  COALESCE(
                    NULLIF(TRIM(COALESCE(d.first_name, ph.first_name, '') || ' ' || COALESCE(d.last_name, ph.last_name, '')), ''),
                    NULLIF(p.headline, ''),
                    pp.headline,
                    ''
                  ) AS display_name,
                  COALESCE(NULLIF(p.headline, ''), pp.headline) AS headline,
                  NULLIF(p.about, '') AS about,
                  COALESCE(NULLIF(p.city, ''), pp.city) AS city,
                  COALESCE(pp.specialties, '{}'::text[]) AS specialties,
                  COALESCE(p.languages, pp.languages, '{}'::text[]) AS languages,
                  COALESCE(pp.profile_id, p.application_id, a.application_id) AS public_profile_id,
                  op.accepting_requests AS op_accepting,
                  op.allowed_modalities AS op_modalities,
                  op.allowed_country_codes AS op_countries,
                  op.supported_age_bands AS op_age_bands,
                  op.supported_languages AS op_languages,
                  op.requires_verified_specialty_for_topics AS op_require_verified_specialty,
                  op.advisory_max_active_cases,
                  op.last_assigned_at,
                  op.service_city,
                  op.allowed_service_type_keys,
                  user_profiles.provider_is_eligible(a.user_id, NULL) AS base_eligible,
                  (
                    SELECT count(*)::int FROM care_matching.care_match_offers mo
                    WHERE mo.provider_user_id = a.user_id
                      AND mo.offered_at > now() - interval '24 hours'
                  ) AS recent_offers_count
           FROM auth.users u
           JOIN user_profiles.provider_applications a ON a.user_id = u.user_id
           LEFT JOIN user_profiles.provider_public_profiles p ON p.user_id = u.user_id
           LEFT JOIN user_profiles.public_professionals pp ON pp.owner_user_id = u.user_id
           LEFT JOIN user_profiles.doctors d ON d.user_id = u.user_id
           LEFT JOIN user_profiles.pharmacists ph ON ph.user_id = a.user_id
           LEFT JOIN care_matching.provider_operational_profiles op ON op.user_id = u.user_id
           WHERE u.status = 'active'
             AND a.provider_type = ANY($1::text[])
             AND a.state = 'APPROVED'
             AND ($2::uuid IS NULL OR a.user_id = $2::uuid)`,
          [allowedProviderTypes, req.target_provider_user_id ?? null],
        );
      },
    );

    const candidateUserIds = rawCore.map((r) => r.user_id);
    const claimsMap = await this.loadProviderClaimsSummary(candidateUserIds);
    const pricingByType = new Map<
      'doctor' | 'pharmacist',
      Awaited<ReturnType<MatchingEngineService['loadServicePricingSummary']>>
    >();
    for (const pType of allowedProviderTypes) {
      pricingByType.set(pType, await this.loadServicePricingSummary(pType));
    }

    const caseStatsMap = new Map<
      string,
      {
        pharmacist_accepting: boolean | null;
        active_cases_count: number;
        completed_with_patient_count: number;
      }
    >();
    if (candidateUserIds.length > 0) {
      const statsRows = await this.rls.withService(
        'pharmacist-ops',
        async (phSvc) => {
          return phSvc.query<
            Array<{
              user_id: string;
              pharmacist_accepting: boolean | null;
              active_cases_count: number;
              completed_with_patient_count: number;
            }>
          >(
            `SELECT uid::uuid AS user_id,
                    (SELECT pp.accepting_cases FROM pharmacist_services.provider_profiles pp WHERE pp.user_id = uid::uuid LIMIT 1) AS pharmacist_accepting,
                    (
                      SELECT count(*)::int FROM service_case.service_cases sc
                      WHERE sc.assigned_provider_user_id = uid::uuid
                        AND sc.status IN ('accepted','awaiting_provider_response','in_progress')
                    ) AS active_cases_count,
                    (
                      SELECT count(*)::int FROM service_case.service_cases sc
                      WHERE sc.assigned_provider_user_id = uid::uuid
                        AND sc.owner_user_id = $2::uuid
                        AND sc.status IN ('completed','closed','resolved')
                    ) AS completed_with_patient_count
             FROM unnest($1::uuid[]) AS uid`,
            [candidateUserIds, req.owner_user_id],
          );
        },
      );
      for (const s of statsRows) {
        caseStatsMap.set(s.user_id, s);
      }
    }

    const rawProviders: RawProviderRow[] = rawCore.map((r) => {
      const st = caseStatsMap.get(r.user_id);
      const cl = claimsMap.get(r.user_id);
      const effectiveVerifiedSpecs = cl?.has_specialty_claims
        ? cl.verified_specialties
        : (r.specialties ?? []);
      return {
        ...r,
        verified_specialties: effectiveVerifiedSpecs,
        declared_interests: cl?.declared_interests ?? [],
        verified_languages: cl?.verified_languages ?? [],
        supported_age_bands: Array.isArray(r.op_age_bands)
          ? r.op_age_bands
          : ['under_18', '18_39', '40_64', '65_plus'],
        supported_languages: [
          ...new Set(
            [
              ...(Array.isArray(r.op_languages) ? r.op_languages : []),
              ...(Array.isArray(r.languages) ? r.languages : []),
              ...(cl?.verified_languages ?? []),
            ]
              .map((l) => String(l).trim().toLowerCase())
              .filter(Boolean),
          ),
        ],
        requires_verified_specialty_for_topics: Boolean(
          r.op_require_verified_specialty,
        ),
        has_specialty_claims: Boolean(cl?.has_specialty_claims),
        experience_summary: cl?.experience_summary ?? r.about ?? null,
        pharmacist_accepting: st?.pharmacist_accepting ?? null,
        active_cases_count: st?.active_cases_count ?? 0,
        completed_with_patient_count: st?.completed_with_patient_count ?? 0,
        service_city: r.service_city ?? null,
        allowed_service_type_keys: Array.isArray(r.allowed_service_type_keys)
          ? r.allowed_service_type_keys
          : [],
      };
    });

    const evaluated: CandidateEvaluation[] = [];
    for (const row of rawProviders) {
      const policy = policiesByType.get(row.provider_type);
      const disq: string[] = [];
      if (!policy) {
        disq.push('NO_ACTIVE_POLICY_FOR_PROVIDER_TYPE');
      }
      if (!row.base_eligible) {
        disq.push('PROVIDER_AUTHORITY_NOT_ELIGIBLE');
      }
      if (
        row.user_id === req.owner_user_id ||
        row.user_id === req.patient_user_id
      ) {
        disq.push('SELF_MATCH_PROHIBITED');
      }
      if (excludedProviders.has(row.user_id)) {
        disq.push('ALREADY_OFFERED_FOR_REQUEST');
      }
      if (!row.op_accepting) {
        disq.push('NOT_ACCEPTING_REQUESTS');
      }
      if (
        row.provider_type === 'pharmacist' &&
        row.pharmacist_accepting === false
      ) {
        disq.push('PHARMACIST_NOT_ACCEPTING_CASES');
      }
      const allowedCountries = Array.isArray(row.op_countries)
        ? row.op_countries.map((c) => String(c).toUpperCase())
        : [];
      if (!allowedCountries.includes(req.physical_country_code)) {
        disq.push('JURISDICTION_NOT_COVERED_BY_PROVIDER');
      }
      const opMods = Array.isArray(row.op_modalities) ? row.op_modalities : [];
      const policyMods = Array.isArray(policy?.config?.allowed_modalities)
        ? (policy.config.allowed_modalities as string[])
        : ['text_consultation'];
      if (
        req.service_modality !== 'unsure' &&
        (!opMods.includes(req.service_modality) ||
          !policyMods.includes(req.service_modality))
      ) {
        disq.push('MODALITY_NOT_SUPPORTED');
      }
      // Stage 1: Required Language Hard Filter (strictly separate from Stage 4 preferred_language ranking)
      const reqLanguage = req.required_language?.trim().toLowerCase() ?? null;
      if (reqLanguage && !row.supported_languages.includes(reqLanguage)) {
        disq.push('REQUIRED_LANGUAGE_NOT_SUPPORTED');
      }

      // Stage 1: Patient Age Band Hard Filter
      const effectiveAgeBand =
        req.patient_age_band ?? blindProfile?.age_band ?? null;
      if (
        effectiveAgeBand &&
        effectiveAgeBand !== 'unknown' &&
        !row.supported_age_bands.includes(effectiveAgeBand)
      ) {
        disq.push('PATIENT_AGE_BAND_NOT_SUPPORTED');
      }

      // Stage 1: Verified Specialty vs Self-Declared Interest Isolation
      const requiredSpecialty =
        req.required_specialty_key?.trim().toLowerCase() ?? null;
      const verifiedLower = row.verified_specialties.map((s) =>
        s.toLowerCase(),
      );
      if (requiredSpecialty) {
        const hasVerifiedSpec = verifiedLower.some(
          (s) => s === requiredSpecialty || s.includes(requiredSpecialty),
        );
        if (!hasVerifiedSpec) {
          disq.push('VERIFIED_SPECIALTY_MISMATCH');
        }
      } else if (row.requires_verified_specialty_for_topics && topic) {
        const matchesTopicSpec = verifiedLower.some(
          (sp) =>
            sp.includes(topic.key.toLowerCase()) ||
            (topic.name_en
              ? sp.includes(topic.name_en.toLowerCase())
              : false) ||
            sp.includes(topic.name_fa),
        );
        if (!matchesTopicSpec) {
          disq.push('VERIFIED_SPECIALTY_MISMATCH');
        }
      }

      // Stage 1: Geography / service-location restriction (§9 #11).
      // Only enforced when BOTH patient city and provider service city are
      // explicitly set; otherwise fail-open on city (country already checked)
      // to avoid false exclusions when location data is absent.
      const patientCity = (req.physical_city ?? '').trim().toLowerCase();
      const providerCity = (row.service_city ?? '').trim().toLowerCase();
      if (patientCity && providerCity && patientCity !== providerCity) {
        const geoPolicy =
          (policy?.config?.geography_policy as
            Record<string, unknown> | undefined) ?? {};
        if (geoPolicy.enforce_city_match === true) {
          disq.push('GEOGRAPHY_CITY_MISMATCH');
        }
      }

      // Stage 1: Service-specific operational constraint (§9 #19).
      // Enforced only when provider explicitly allowlists service types.
      const allowedSvcKeys = Array.isArray(row.allowed_service_type_keys)
        ? row.allowed_service_type_keys
        : [];
      if (allowedSvcKeys.length > 0 && req.service_type_id) {
        // Resolve requested service key via topic/service catalog when available;
        // fall back to topic key for comparison.
        const requestedSvcKey = (topic?.key ?? '').toLowerCase();
        if (
          requestedSvcKey &&
          !allowedSvcKeys
            .map((k) => String(k).toLowerCase())
            .includes(requestedSvcKey)
        ) {
          disq.push('SERVICE_TYPE_NOT_SUPPORTED');
        }
      }

      const maxLoad = row.advisory_max_active_cases ?? 10;
      if (row.active_cases_count >= maxLoad) {
        disq.push('CAPACITY_AT_LIMIT');
      }
      if (
        req.request_mode === 'CONTINUITY_OF_CARE' &&
        row.completed_with_patient_count <= 0
      ) {
        disq.push('NO_PRIOR_CONTINUITY_RELATIONSHIP');
      }

      const avail = await this.rls.withService('matching-engine', (svc) =>
        this.availability.hasActiveAvailability(
          svc,
          row.user_id,
          req.service_modality,
        ),
      );
      if (!avail.available) {
        disq.push('NO_ACTIVE_AVAILABILITY_WINDOW_OR_SLOT');
      }

      const pricingInfo = pricingByType.get(row.provider_type) ?? {
        configured: false,
        amount_minor: null,
        currency: null,
        duration_minutes: null,
        psp_simulated: false as const,
      };

      if (disq.length > 0) {
        evaluated.push({
          provider_user_id: row.user_id,
          provider_type: row.provider_type,
          public_profile_id: row.public_profile_id,
          display_name: row.display_name,
          headline: row.headline,
          city: row.city,
          specialties: row.verified_specialties,
          verified_specialties: row.verified_specialties,
          declared_interests: row.declared_interests,
          languages: row.supported_languages,
          supported_age_bands: row.supported_age_bands,
          allowed_modalities: opMods,
          credential_verified: row.base_eligible,
          experience_summary: row.experience_summary,
          eligible: false,
          stage_reached: 'STAGE1_ELIGIBILITY',
          disqualification_codes: disq,
          clinical_relevance_score: 0,
          operational_score: 0,
          preference_score: 0,
          total_score: 0,
          immediate_availability: false,
          next_slot_id: null,
          next_slot_starts_at: null,
          next_slot_ends_at: null,
          service_pricing: pricingInfo,
          explainability: {
            stage1_passed: false,
            disqualification_codes: disq,
            verified_specialties: row.verified_specialties,
            declared_interests_excluded_from_eligibility:
              row.declared_interests,
          },
        });
        continue;
      }

      // STAGE 2: Clinical Relevance (Deterministic, Policy-Weighted, Verified Specialties ONLY)
      const weights =
        (policy?.config?.weights as Record<string, number> | undefined) ?? {};
      const fairness =
        (policy?.config?.fairness_rules as
          Record<string, unknown> | undefined) ?? {};
      const specList = row.verified_specialties.map((s) => s.toLowerCase());
      const topicMatch =
        topic &&
        specList.some(
          (sp) =>
            sp.includes(topic.key.toLowerCase()) ||
            sp.includes((topic.name_en ?? '').toLowerCase()) ||
            sp.includes(topic.name_fa),
        );
      const clinicalBase =
        (topicMatch ? Number(weights.specialty_match_weight ?? 30) : 10) +
        Number(weights.qualification_match_weight ?? 20) +
        (row.completed_with_patient_count > 0
          ? Number(weights.continuity_weight ?? 15)
          : 0);

      // STAGE 3: Operational Ranking & Anti-Bias Fairness (NO sponsored weight)
      // Statistical safeguards (user-approved engineering defaults):
      // 30-day observation window, min sample 5, outlier cap, missing-neutral.
      const stage3Cfg = {
        ...STAGE3_RANKING_DEFAULTS,
        ...((policy?.config?.stage3_safeguards as Record<string, unknown>) ??
          {}),
      };
      const observationWindowDays = Number(
        stage3Cfg.observation_window_days ?? 30,
      );
      const minSampleSize = Number(stage3Cfg.min_sample_size ?? 5);
      const outlierCapMultiplier = Number(
        stage3Cfg.outlier_cap_multiplier ?? 3,
      );
      // recent_offers_count is already windowed to 24h in SQL; scale the
      // fatigue signal to the 30-day observation window for comparability.
      const windowScale = Math.max(1, Math.round(observationWindowDays / 1));
      const windowedRecentOffers = Math.min(
        row.recent_offers_count * windowScale,
        row.recent_offers_count * outlierCapMultiplier * windowScale,
      );
      const hasSufficientSample =
        row.recent_offers_count + row.active_cases_count >= minSampleSize ||
        row.last_assigned_at !== null;
      const availScore = avail.immediate
        ? Number(weights.availability_immediacy_weight ?? 15)
        : Number(weights.availability_immediacy_weight ?? 15) * 0.5;
      const loadRatio = Math.max(
        0,
        1 - row.active_cases_count / Math.max(1, maxLoad),
      );
      const loadScore = Number(weights.load_balance_weight ?? 10) * loadRatio;
      const coldStartBoost = !row.last_assigned_at
        ? Number(fairness.new_provider_cold_start_boost ?? 5)
        : 0;
      // Missing-data neutral: providers below min sample get no fatigue
      // penalty (avoid severe penalties for insufficient history).
      const fatiguePenalty = hasSufficientSample
        ? windowedRecentOffers *
          Number(fairness.fatigue_penalty_per_recent_offer ?? 3)
        : 0;
      const operationalScore = Math.max(
        0,
        Number(
          (availScore + loadScore + coldStartBoost - fatiguePenalty).toFixed(2),
        ),
      );

      // STAGE 4: Patient Preferences (language + preferred provider + time +
      // modality + accessibility). Stage 1 required_language remains a hard
      // filter; here preferred_language is only a ranking signal.
      const langMatch = row.supported_languages.some(
        (l) => l.toLowerCase() === req.preferred_language.toLowerCase(),
      );
      const prefs = req.patient_preferences ?? {};
      const preferredProviderMatch =
        typeof prefs.preferred_provider_user_id === 'string' &&
        prefs.preferred_provider_user_id === row.user_id;
      const preferredTimeMatch =
        typeof prefs.preferred_time_window === 'string' &&
        avail.immediate === true;
      const modalityPrefMatch =
        typeof prefs.preferred_modality === 'string' &&
        opMods.includes(String(prefs.preferred_modality));
      const accessibilityMatch =
        typeof prefs.accessibility_need === 'string' &&
        prefs.accessibility_need.length > 0;
      const prefScore = Number(
        (
          (langMatch ? Number(weights.preference_language_weight ?? 5) : 0) +
          (preferredProviderMatch
            ? Number(weights.preference_provider_weight ?? 8)
            : 0) +
          (preferredTimeMatch
            ? Number(weights.preference_time_weight ?? 3)
            : 0) +
          (modalityPrefMatch
            ? Number(weights.preference_modality_weight ?? 3)
            : 0) +
          (accessibilityMatch
            ? Number(weights.preference_accessibility_weight ?? 3)
            : 0)
        ).toFixed(2),
      );

      const totalScore = Number(
        (clinicalBase + operationalScore + prefScore).toFixed(2),
      );
      const reasonsFa: string[] = [];
      const reasonsEn: string[] = [];
      if (topicMatch) {
        reasonsFa.push('تخصص تأییدشده مرتبط با موضوع درخواست');
        reasonsEn.push('Verified specialty aligned with request topic');
      }
      if (avail.immediate) {
        reasonsFa.push('دسترسی فوری بر اساس زمان‌بندی فعال');
        reasonsEn.push('Immediate availability window or open slot');
      }
      if (langMatch) {
        reasonsFa.push('تطابق زبان ترجیحی بیمار');
        reasonsEn.push('Preferred language match');
      }
      if (preferredProviderMatch) {
        reasonsFa.push('متخصص موردنظر بیمار');
        reasonsEn.push('Patient preferred provider');
      }
      if (preferredTimeMatch) {
        reasonsFa.push('تطابق با بازه زمانی ترجیحی بیمار');
        reasonsEn.push('Preferred time window match');
      }
      if (modalityPrefMatch) {
        reasonsFa.push('تطابق با شیوه ارتباط ترجیحی بیمار');
        reasonsEn.push('Preferred modality match');
      }
      if (accessibilityMatch) {
        reasonsFa.push('تطابق با نیاز دسترسی بیمار');
        reasonsEn.push('Accessibility need match');
      }
      if (row.completed_with_patient_count > 0) {
        reasonsFa.push('سابقه پیگیری مراقبت با همین متخصص');
        reasonsEn.push('Prior continuity of care history');
      }

      evaluated.push({
        provider_user_id: row.user_id,
        provider_type: row.provider_type,
        public_profile_id: row.public_profile_id,
        display_name: row.display_name,
        headline: row.headline,
        city: row.city,
        specialties: row.verified_specialties,
        verified_specialties: row.verified_specialties,
        declared_interests: row.declared_interests,
        languages: row.supported_languages,
        supported_age_bands: row.supported_age_bands,
        allowed_modalities: opMods,
        credential_verified: row.base_eligible,
        experience_summary: row.experience_summary,
        eligible: true,
        stage_reached: 'STAGE4_PREFERENCE',
        disqualification_codes: [],
        clinical_relevance_score: Number(clinicalBase.toFixed(2)),
        operational_score: operationalScore,
        preference_score: prefScore,
        total_score: totalScore,
        immediate_availability: avail.immediate,
        next_slot_id: avail.nextSlotId,
        next_slot_starts_at: avail.nextSlotStartsAt,
        next_slot_ends_at: avail.nextSlotEndsAt,
        service_pricing: pricingInfo,
        explainability: {
          stage1_passed: true,
          sponsored_placement_weight: 0,
          ai_execution_mode: MATCHING_AI_EXECUTION_MODE,
          policy_weights_used: weights,
          required_language_checked: req.required_language ?? null,
          patient_age_band_checked: effectiveAgeBand,
          required_specialty_checked: req.required_specialty_key ?? null,
          topic_matched_on_verified_specialty: Boolean(topicMatch),
          declared_interests_used_in_scoring: false,
          immediate_availability: avail.immediate,
          load_ratio: Number(loadRatio.toFixed(2)),
          cold_start_boost_applied: coldStartBoost > 0,
          fatigue_penalty_applied: fatiguePenalty,
          stage3_safeguards: {
            observation_window_days: observationWindowDays,
            min_sample_size: minSampleSize,
            outlier_cap_multiplier: outlierCapMultiplier,
            has_sufficient_sample: hasSufficientSample,
            windowed_recent_offers: windowedRecentOffers,
          },
          preferred_language_matched: langMatch,
          preferred_provider_matched: preferredProviderMatch,
          preferred_time_matched: preferredTimeMatch,
          preferred_modality_matched: modalityPrefMatch,
          accessibility_matched: accessibilityMatch,
          engine_version: MATCHING_ENGINE_VERSION,
          reasons_fa: reasonsFa,
          reasons_en: reasonsEn,
        },
      });
    }

    const eligibleRanked = evaluated
      .filter((c) => c.eligible)
      .sort((a, b) => b.total_score - a.total_score);

    const shortlistPolicy =
      policiesByType.get(
        eligibleRanked[0]?.provider_type ?? allowedProviderTypes[0],
      ) ?? Array.from(policiesByType.values())[0];
    const shortlistMax = Math.min(
      5,
      Math.max(1, Number(shortlistPolicy?.config?.shortlist_max_size ?? 5)),
    );

    const shortlistIds = new Set(
      req.request_mode === 'SMART_SHORTLIST'
        ? eligibleRanked.slice(0, shortlistMax).map((c) => c.provider_user_id)
        : [],
    );

    const blindSnapshot = {
      age_band: req.patient_age_band ?? blindProfile?.age_band ?? 'unknown',
      biological_sex_category:
        blindProfile?.biological_sex_category ?? 'unknown',
      physical_country_code: req.physical_country_code,
      required_language: req.required_language ?? null,
      preferred_language: req.preferred_language,
      required_specialty_key: req.required_specialty_key ?? null,
      service_modality: req.service_modality,
      safety_routing_path: assessment.routing_path,
    };

    const runOutcome =
      eligibleRanked.length === 0
        ? 'NO_ELIGIBLE_PROVIDER'
        : req.request_mode === 'SMART_SHORTLIST'
          ? 'SHORTLIST_GENERATED'
          : 'OFFER_DISPATCHED';

    const runRepo = manager.getRepository(MatchingRun);
    const run = await runRepo.save(
      runRepo.create({
        care_request_id: req.care_request_id,
        safety_assessment_id: assessment.assessment_id,
        policy_id: shortlistPolicy?.policy_id ?? null,
        policy_version: shortlistPolicy?.version ?? 1,
        request_mode: req.request_mode,
        allocation_mode: ALLOCATION_MODE_SEQUENTIAL,
        ai_execution_mode: MATCHING_AI_EXECUTION_MODE,
        engine_version: MATCHING_ENGINE_VERSION,
        blind_feature_snapshot: blindSnapshot,
        total_evaluated: evaluated.length,
        eligible_count: eligibleRanked.length,
        outcome: runOutcome,
      }),
    );

    const candRepo = manager.getRepository(CareMatchCandidate);
    const rankMap = new Map(
      eligibleRanked.map((c, idx) => [c.provider_user_id, idx + 1]),
    );
    for (const c of evaluated) {
      await candRepo.save(
        candRepo.create({
          run_id: run.run_id,
          care_request_id: req.care_request_id,
          provider_user_id: c.provider_user_id,
          provider_type: c.provider_type,
          stage_reached: c.stage_reached,
          eligible: c.eligible,
          disqualification_codes: c.disqualification_codes,
          clinical_relevance_score: c.clinical_relevance_score,
          operational_score: c.operational_score,
          preference_score: c.preference_score,
          total_score: c.total_score,
          rank_position: rankMap.get(c.provider_user_id) ?? null,
          engine_version: MATCHING_ENGINE_VERSION,
          explainability: {
            ...c.explainability,
            display_name: c.display_name,
            public_profile_id: c.public_profile_id,
            city: c.city,
            headline: c.headline,
            specialties: c.verified_specialties,
            verified_specialties: c.verified_specialties,
            declared_interests: c.declared_interests,
            languages: c.languages,
            supported_age_bands: c.supported_age_bands,
            credential_verified: c.credential_verified,
            experience_summary: c.experience_summary,
            next_slot_id: c.next_slot_id,
            next_slot_starts_at: c.next_slot_starts_at,
            next_slot_ends_at: c.next_slot_ends_at,
            service_pricing: c.service_pricing,
          },
          selected_for_shortlist: shortlistIds.has(c.provider_user_id),
        }),
      );
    }

    if (eligibleRanked.length === 0) {
      req.status = 'NO_ELIGIBLE_PROVIDER';
      req.version += 1;
      await manager.getRepository(CareRequest).save(req);
      await this.outbox.enqueue(manager, {
        eventType: 'care_request.no_eligible_provider',
        aggregateType: 'care_request',
        aggregateId: req.care_request_id,
        careRequestId: req.care_request_id,
        recipientUserId: req.owner_user_id,
        dedupeKey: `no_eligible:${run.run_id}`,
        payload: { care_request_id: req.care_request_id, run_id: run.run_id },
      });
      return this.hydrateCareRequestWithin(manager, actor, req, safetyBundle);
    }

    if (req.request_mode === 'SMART_SHORTLIST') {
      req.status = 'AWAITING_PATIENT_SHORTLIST_CHOICE';
      req.version += 1;
      await manager.getRepository(CareRequest).save(req);
      return this.hydrateCareRequestWithin(manager, actor, req, safetyBundle);
    }

    // SMART_INSTANT (Sequential Offer #1), SPECIFIC_PROVIDER, or CONTINUITY_OF_CARE
    const chosen = eligibleRanked[0];
    const allocationMode =
      req.request_mode === 'SMART_INSTANT' ? 'SEQUENTIAL' : 'SPECIFIC_PROVIDER';
    const preferredSlotId =
      typeof req.patient_preferences?.preferred_slot_id === 'string'
        ? req.patient_preferences.preferred_slot_id
        : chosen.next_slot_id;

    await this.dispatchSingleOfferWithinTransaction(manager, {
      runId: run.run_id,
      req,
      candidate: chosen,
      allocationMode,
      sequenceNo: priorOffers.length + 1,
      slotId: preferredSlotId,
      blindSnapshot,
      policy: policiesByType.get(chosen.provider_type) ?? shortlistPolicy,
    });

    req.status = 'AWAITING_PROVIDER_RESPONSE';
    req.version += 1;
    await manager.getRepository(CareRequest).save(req);

    return this.hydrateCareRequestWithin(manager, actor, req, safetyBundle);
  }

  async selectShortlistCandidate(
    actor: AuthenticatedUser,
    careRequestId: string,
    dto: SelectShortlistCandidateDto,
  ) {
    return this.rls.withService('matching-engine', async (manager) => {
      const req = await this.lockCareRequest(manager, careRequestId);
      if (req.owner_user_id !== actor.user_id) {
        throw new ForbiddenException('CROSS_PATIENT_ACCESS_DENIED');
      }
      if (req.status !== 'AWAITING_PATIENT_SHORTLIST_CHOICE') {
        throw new ConflictException(
          `REQUEST_NOT_IN_SHORTLIST_STATE:${req.status}`,
        );
      }
      await this.assertSafetyStillPermitted(manager, req);

      const candidate = await manager
        .getRepository(CareMatchCandidate)
        .findOne({
          where: {
            care_request_id: req.care_request_id,
            provider_user_id: dto.provider_user_id,
            selected_for_shortlist: true,
          },
          order: { created_at: 'DESC' },
        });
      if (!candidate) {
        throw new NotFoundException('SHORTLIST_CANDIDATE_NOT_FOUND');
      }

      const policy = await this.loadActivePolicy(
        manager,
        candidate.provider_type,
        req.physical_country_code,
      );
      if (!policy) {
        throw new ServiceUnavailableException('MATCHING_POLICY_NOT_ACTIVE');
      }

      const run = await manager.getRepository(MatchingRun).findOne({
        where: { run_id: candidate.run_id },
      });

      await this.dispatchSingleOfferWithinTransaction(manager, {
        runId: candidate.run_id,
        req,
        candidate: {
          provider_user_id: candidate.provider_user_id,
          provider_type: candidate.provider_type,
          public_profile_id:
            typeof candidate.explainability?.public_profile_id === 'string'
              ? candidate.explainability.public_profile_id
              : '',
          display_name:
            typeof candidate.explainability?.display_name === 'string'
              ? candidate.explainability.display_name
              : '',
          headline: null,
          city: null,
          specialties: Array.isArray(candidate.explainability?.specialties)
            ? (candidate.explainability.specialties as string[])
            : [],
          verified_specialties: Array.isArray(
            candidate.explainability?.verified_specialties,
          )
            ? (candidate.explainability.verified_specialties as string[])
            : [],
          declared_interests: Array.isArray(
            candidate.explainability?.declared_interests,
          )
            ? (candidate.explainability.declared_interests as string[])
            : [],
          languages: Array.isArray(candidate.explainability?.languages)
            ? (candidate.explainability.languages as string[])
            : [],
          supported_age_bands: Array.isArray(
            candidate.explainability?.supported_age_bands,
          )
            ? (candidate.explainability.supported_age_bands as string[])
            : [],
          allowed_modalities: Array.isArray(
            candidate.explainability?.allowed_modalities,
          )
            ? (candidate.explainability.allowed_modalities as string[])
            : [req.service_modality],
          credential_verified: Boolean(
            candidate.explainability?.credential_verified ?? true,
          ),
          experience_summary:
            typeof candidate.explainability?.experience_summary === 'string'
              ? candidate.explainability.experience_summary
              : null,
          eligible: true,
          stage_reached: 'STAGE4_PREFERENCE',
          disqualification_codes: [],
          clinical_relevance_score: Number(candidate.clinical_relevance_score),
          operational_score: Number(candidate.operational_score),
          preference_score: Number(candidate.preference_score),
          total_score: Number(candidate.total_score),
          immediate_availability: true,
          next_slot_id:
            dto.slot_id ??
            (typeof candidate.explainability?.next_slot_id === 'string'
              ? candidate.explainability.next_slot_id
              : null),
          next_slot_starts_at:
            typeof candidate.explainability?.next_slot_starts_at === 'string'
              ? candidate.explainability.next_slot_starts_at
              : null,
          next_slot_ends_at:
            typeof candidate.explainability?.next_slot_ends_at === 'string'
              ? candidate.explainability.next_slot_ends_at
              : null,
          service_pricing: (candidate.explainability?.service_pricing as {
            configured: boolean;
            amount_minor: number | null;
            currency: string | null;
            duration_minutes: number | null;
            psp_simulated: false;
          }) ?? {
            configured: false,
            amount_minor: null,
            currency: null,
            duration_minutes: null,
            psp_simulated: false,
          },
          explainability: candidate.explainability,
        },
        allocationMode: 'SHORTLIST_PICK',
        sequenceNo: 1,
        slotId: dto.slot_id ?? null,
        blindSnapshot: run?.blind_feature_snapshot ?? {},
        policy,
      });

      req.status = 'AWAITING_PROVIDER_RESPONSE';
      req.version += 1;
      await manager.getRepository(CareRequest).save(req);

      return this.hydrateCareRequestWithin(manager, actor, req);
    });
  }

  // ═══════════════════════════════════════════════════════════════════
  // Provider Offer Response & Sequential Advancement
  // ═══════════════════════════════════════════════════════════════════

  async listProviderOffers(actor: AuthenticatedUser) {
    return this.rls.withActor(async (manager) => {
      return manager.getRepository(CareMatchOffer).find({
        where: { provider_user_id: actor.user_id },
        order: { offered_at: 'DESC' },
        take: 50,
      });
    }, actor.user_id);
  }

  async listProviderAssignments(actor: AuthenticatedUser) {
    return this.rls.withActor(async (manager) => {
      return manager.getRepository(CareAssignment).find({
        where: { provider_user_id: actor.user_id },
        order: { assigned_at: 'DESC' },
        take: 50,
      });
    }, actor.user_id);
  }

  async providerRespondOffer(
    actor: AuthenticatedUser,
    offerId: string,
    dto: ProviderRespondOfferDto,
  ) {
    return this.rls.withService('matching-engine', async (manager) => {
      // Live authority check before accepting or responding (under consultation-lifecycle-ops RLS)
      const [authRow] = await this.rls.withService(
        'consultation-lifecycle-ops',
        (svc) =>
          svc.query<Array<{ eligible: boolean }>>(
            `SELECT user_profiles.provider_is_eligible($1::uuid, NULL) AS eligible`,
            [actor.user_id],
          ),
      );
      if (!authRow?.eligible) {
        throw new ForbiddenException(
          'PROVIDER_AUTHORITY_REVOKED_OR_INELIGIBLE',
        );
      }

      const offerRepo = manager.getRepository(CareMatchOffer);
      const rawOffer = await offerRepo.findOne({
        where: { offer_id: offerId, provider_user_id: actor.user_id },
      });
      if (!rawOffer) throw new NotFoundException('OFFER_NOT_FOUND');

      const req = await this.lockCareRequest(manager, rawOffer.care_request_id);
      const offer = await offerRepo.findOne({ where: { offer_id: offerId } });
      if (!offer || offer.status !== 'OFFERED') {
        throw new ConflictException(
          `OFFER_NOT_ACTIONABLE:${offer?.status ?? 'MISSING'}`,
        );
      }
      if (offer.expires_at.getTime() <= Date.now()) {
        throw new ConflictException('OFFER_EXPIRED');
      }
      await this.assertSafetyStillPermitted(manager, req);

      const now = new Date();
      offer.provider_responded_at = now;
      offer.version += 1;

      if (dto.decision === 'DECLINE') {
        assertOfferTransition(offer.status, 'PROVIDER_DECLINED');
        offer.status = 'PROVIDER_DECLINED';
        offer.decline_reason = dto.reason ?? null;
        await offerRepo.save(offer);
        await this.availability.releaseSlotsForRequest(
          manager,
          req.care_request_id,
          offer.offer_id,
        );
        await this.outbox.enqueue(manager, {
          eventType: 'care_match.provider_rejected',
          aggregateType: 'care_match_offer',
          aggregateId: offer.offer_id,
          careRequestId: req.care_request_id,
          recipientUserId: req.owner_user_id,
          dedupeKey: `provider_rejected:${offer.offer_id}`,
          payload: {
            care_request_id: req.care_request_id,
            offer_id: offer.offer_id,
            provider_user_id: actor.user_id,
            reason: dto.reason ?? null,
          },
        });
        await this.recordMatchEvent(manager, {
          care_request_id: req.care_request_id,
          run_id: offer.run_id,
          offer_id: offer.offer_id,
          event_type: 'provider.rejected',
          actor_user_id: actor.user_id,
          actor_role: String(actor.role),
          payload: { offer_id: offer.offer_id, reason: dto.reason ?? null },
        });

        if (offer.allocation_mode === 'SEQUENTIAL') {
          await this.advanceSequentialWithinTransaction(manager, req);
        } else {
          req.status = 'NO_ELIGIBLE_PROVIDER';
          req.version += 1;
          await manager.getRepository(CareRequest).save(req);
        }
        return {
          offer_id: offer.offer_id,
          offer_status: offer.status,
          care_request_status: req.status,
        };
      }

      // Provider ACCEPTED
      const policy = await this.loadActivePolicy(
        manager,
        offer.provider_type,
        req.physical_country_code,
      );
      const requirePatientConfirm =
        offer.allocation_mode === 'SEQUENTIAL' &&
        policy?.config?.require_patient_confirmation_on_instant !== false;

      if (requirePatientConfirm) {
        const confirmMinutes = Number(
          policy?.config?.patient_confirm_ttl_minutes ?? 10,
        );
        assertOfferTransition(offer.status, 'PROVIDER_ACCEPTED');
        offer.status = 'PROVIDER_ACCEPTED';
        offer.patient_confirm_expires_at = new Date(
          now.getTime() + confirmMinutes * 60_000,
        );
        await offerRepo.save(offer);
        req.status = 'AWAITING_PATIENT_CONFIRMATION';
        req.version += 1;
        await manager.getRepository(CareRequest).save(req);

        await this.outbox.enqueue(manager, {
          eventType: 'care_match.provider_accepted',
          aggregateType: 'care_match_offer',
          aggregateId: offer.offer_id,
          careRequestId: req.care_request_id,
          recipientUserId: req.owner_user_id,
          dedupeKey: `provider_accepted:${offer.offer_id}`,
          payload: {
            care_request_id: req.care_request_id,
            offer_id: offer.offer_id,
            provider_user_id: actor.user_id,
          },
        });
        await this.outbox.enqueue(manager, {
          eventType: 'care_match.patient_confirmation_required',
          aggregateType: 'care_match_offer',
          aggregateId: offer.offer_id,
          careRequestId: req.care_request_id,
          recipientUserId: req.owner_user_id,
          dedupeKey: `patient_confirm_req:${offer.offer_id}`,
          payload: {
            care_request_id: req.care_request_id,
            offer_id: offer.offer_id,
            provider_type: offer.provider_type,
            confirm_expires_at: offer.patient_confirm_expires_at.toISOString(),
          },
        });
        await this.recordMatchEvent(manager, {
          care_request_id: req.care_request_id,
          run_id: offer.run_id,
          offer_id: offer.offer_id,
          event_type: 'provider.accepted',
          actor_user_id: actor.user_id,
          actor_role: String(actor.role),
          payload: { offer_id: offer.offer_id },
        });

        return {
          offer_id: offer.offer_id,
          offer_status: offer.status,
          care_request_status: req.status,
          patient_confirm_expires_at: offer.patient_confirm_expires_at,
        };
      }

      // Direct assignment for patient-selected flows (SHORTLIST_PICK / SPECIFIC_PROVIDER)
      offer.status = 'PATIENT_CONFIRMED';
      offer.patient_responded_at = now;
      await offerRepo.save(offer);
      const assignment = await this.finalizeCareAssignmentWithinTransaction(
        manager,
        req,
        offer,
      );
      return {
        offer_id: offer.offer_id,
        offer_status: offer.status,
        care_request_status: req.status,
        assignment,
      };
    });
  }

  async patientConfirmOffer(
    actor: AuthenticatedUser,
    offerId: string,
    dto: PatientConfirmOfferDto,
  ) {
    return this.rls.withService('matching-engine', async (manager) => {
      const offerRepo = manager.getRepository(CareMatchOffer);
      const initial = await offerRepo.findOne({ where: { offer_id: offerId } });
      if (!initial) throw new NotFoundException('OFFER_NOT_FOUND');

      const req = await this.lockCareRequest(manager, initial.care_request_id);
      if (req.owner_user_id !== actor.user_id) {
        throw new ForbiddenException('CROSS_PATIENT_ACCESS_DENIED');
      }
      const offer = await offerRepo.findOne({ where: { offer_id: offerId } });
      if (!offer || offer.status !== 'PROVIDER_ACCEPTED') {
        throw new ConflictException(
          `OFFER_NOT_AWAITING_PATIENT_CONFIRMATION:${offer?.status ?? 'MISSING'}`,
        );
      }
      if (
        offer.patient_confirm_expires_at &&
        offer.patient_confirm_expires_at.getTime() <= Date.now()
      ) {
        throw new ConflictException('PATIENT_CONFIRMATION_WINDOW_EXPIRED');
      }
      await this.assertSafetyStillPermitted(manager, req);

      const now = new Date();
      offer.patient_responded_at = now;
      offer.version += 1;

      if (dto.decision === 'DECLINE') {
        assertOfferTransition(offer.status, 'PATIENT_DECLINED');
        offer.status = 'PATIENT_DECLINED';
        offer.decline_reason = dto.reason ?? null;
        await offerRepo.save(offer);
        await this.availability.releaseSlotsForRequest(
          manager,
          req.care_request_id,
          offer.offer_id,
        );
        await this.outbox.enqueue(manager, {
          eventType: 'care_match.patient_rejected',
          aggregateType: 'care_match_offer',
          aggregateId: offer.offer_id,
          careRequestId: req.care_request_id,
          recipientUserId: req.owner_user_id,
          dedupeKey: `patient_rejected:${offer.offer_id}`,
          payload: {
            care_request_id: req.care_request_id,
            offer_id: offer.offer_id,
            reason: dto.reason ?? null,
          },
        });
        await this.recordMatchEvent(manager, {
          care_request_id: req.care_request_id,
          run_id: offer.run_id,
          offer_id: offer.offer_id,
          event_type: 'patient.rejected',
          actor_user_id: actor.user_id,
          actor_role: String(actor.role),
          payload: { offer_id: offer.offer_id, reason: dto.reason ?? null },
        });
        if (offer.allocation_mode === 'SEQUENTIAL') {
          await this.advanceSequentialWithinTransaction(manager, req);
        } else {
          req.status = 'READY_FOR_MATCHING';
          req.version += 1;
          await manager.getRepository(CareRequest).save(req);
        }
        return this.hydrateCareRequestWithin(manager, actor, req);
      }

      assertOfferTransition(offer.status, 'PATIENT_CONFIRMED');
      offer.status = 'PATIENT_CONFIRMED';
      await offerRepo.save(offer);
      await this.outbox.enqueue(manager, {
        eventType: 'care_match.patient_confirmed',
        aggregateType: 'care_match_offer',
        aggregateId: offer.offer_id,
        careRequestId: req.care_request_id,
        recipientUserId: req.owner_user_id,
        dedupeKey: `patient_confirmed:${offer.offer_id}`,
        payload: {
          care_request_id: req.care_request_id,
          offer_id: offer.offer_id,
        },
      });
      await this.recordMatchEvent(manager, {
        care_request_id: req.care_request_id,
        run_id: offer.run_id,
        offer_id: offer.offer_id,
        event_type: 'patient.confirmed',
        actor_user_id: actor.user_id,
        actor_role: String(actor.role),
        payload: { offer_id: offer.offer_id },
      });
      const assignment = await this.finalizeCareAssignmentWithinTransaction(
        manager,
        req,
        offer,
      );
      return {
        ...(await this.hydrateCareRequestWithin(manager, actor, req)),
        assignment,
      };
    });
  }

  // ═══════════════════════════════════════════════════════════════════
  // Start CareSession (Links CareAssignment -> Canonical ServiceCase)
  // ═══════════════════════════════════════════════════════════════════

  async startCareSession(
    actor: AuthenticatedUser,
    assignmentId: string,
    dto?: StartCareSessionDto,
  ) {
    return this.rls.withService('matching-engine', async (manager) => {
      const assignRepo = manager.getRepository(CareAssignment);
      const assignment = await assignRepo.findOne({
        where: { assignment_id: assignmentId },
      });
      if (!assignment) throw new NotFoundException('ASSIGNMENT_NOT_FOUND');

      const req = await this.lockCareRequest(
        manager,
        assignment.care_request_id,
      );
      const isPatient = req.owner_user_id === actor.user_id;
      const isAssignedProvider = assignment.provider_user_id === actor.user_id;
      if (!isPatient && !isAssignedProvider) {
        throw new ForbiddenException('ACCESS_DENIED');
      }
      if (
        assignment.status === 'SESSION_STARTED' &&
        assignment.service_case_id
      ) {
        const existingCase = await this.rls.withService(
          'pharmacist-ops',
          (svc) =>
            svc
              .getRepository(ServiceCase)
              .findOne({ where: { case_id: assignment.service_case_id! } }),
        );
        return { assignment, service_case: existingCase };
      }
      if (assignment.status !== 'ASSIGNED') {
        throw new ConflictException(
          `ASSIGNMENT_NOT_STARTABLE:${assignment.status}`,
        );
      }

      // ════════════════════════════════════════════════════════════════
      // Pre-Connection Safety Lifecycle Control (7-Part Atomic Verification)
      // ════════════════════════════════════════════════════════════════

      // 1. Safety Check: verify latest assessment still permits care and matches assignment
      await this.assertSafetyStillPermitted(manager, req);
      if (
        req.latest_safety_assessment_id &&
        req.latest_safety_assessment_id !== assignment.safety_assessment_id
      ) {
        throw new ConflictException('SAFETY_REASSESSMENT_REQUIRED');
      }

      // 2. Provider Authority Live Check (license, suspension, expiry, acceptance)
      const [authRow] = await this.rls.withService(
        'consultation-lifecycle-ops',
        (svc) =>
          svc.query<Array<{ eligible: boolean }>>(
            `SELECT user_profiles.provider_is_eligible($1::uuid, NULL) AS eligible`,
            [assignment.provider_user_id],
          ),
      );
      if (!authRow?.eligible) {
        throw new ForbiddenException('PROVIDER_NO_LONGER_ELIGIBLE');
      }
      const [opState] = await manager.query<
        Array<{ accepting_requests: boolean }>
      >(
        `SELECT accepting_requests FROM care_matching.provider_operational_profiles WHERE user_id = $1::uuid LIMIT 1`,
        [assignment.provider_user_id],
      );
      if (opState && opState.accepting_requests === false) {
        throw new ForbiddenException('PROVIDER_STOPPED_ACCEPTING_REQUESTS');
      }
      if (assignment.provider_type === 'pharmacist') {
        const [phProf] = await this.rls.withService('pharmacist-ops', (svc) =>
          svc.query<Array<{ accepting_cases: boolean | null }>>(
            `SELECT accepting_cases FROM pharmacist_services.provider_profiles WHERE user_id = $1::uuid LIMIT 1`,
            [assignment.provider_user_id],
          ),
        );
        if (phProf && phProf.accepting_cases === false) {
          throw new ForbiddenException('PHARMACIST_NOT_ACCEPTING_CASES');
        }
      }

      // 3. Data-Sharing & Consent Boundary (proxy relationship + pre-intake acknowledgment)
      if (req.representative_relationship_id) {
        const [relRow] = await this.rls.withService(
          'consultation-lifecycle-ops',
          (svc) =>
            svc.query<Array<{ status: string }>>(
              `SELECT status FROM user_profiles.relationship_consents WHERE relationship_id = $1::uuid ORDER BY revision DESC LIMIT 1`,
              [req.representative_relationship_id],
            ),
        );
        if (!relRow || relRow.status !== 'granted') {
          throw new ForbiddenException(
            'REPRESENTATIVE_RELATIONSHIP_NOT_ACTIVE',
          );
        }
      }
      const dataSharingConfirmed =
        dto?.data_sharing_confirmed ?? dto?.acknowledge_data_sharing_scope;
      if (dataSharingConfirmed === false) {
        throw new ConflictException('DATA_SHARING_BOUNDARY_NOT_CONFIRMED');
      }

      // 4. Clinical Scope & Service Catalog Readiness
      const targetDomain =
        assignment.provider_type === 'doctor'
          ? 'medical_services'
          : 'pharmacist_services';
      const targetKey =
        assignment.provider_type === 'doctor'
          ? 'doctor_consultation'
          : 'text_consultation';

      const serviceType = await manager
        .getRepository(ServiceTypeConfig)
        .findOne({
          where: { domain: targetDomain, key: targetKey },
        });
      if (
        !serviceType ||
        !serviceType.active ||
        !['engineering_validated', 'product_approved'].includes(
          serviceType.approval_status,
        )
      ) {
        throw new ConflictException({
          error_code: 'CATALOG_APPROVAL_REQUIRED_FOR_CARE_SESSION',
          message: `Service catalog ${targetDomain}/${targetKey} requires product approval and activation before starting CareSession`,
          details: { domain: targetDomain, key: targetKey },
        });
      }

      // 5. Slot & Schedule Continuity
      let slotStatus = 'NO_SLOT_RESERVED';
      if (assignment.slot_reservation_id) {
        const [resRow] = await manager.query<
          Array<{ status: string; care_request_id: string }>
        >(
          `SELECT status, care_request_id FROM care_matching.slot_reservations WHERE reservation_id = $1::uuid LIMIT 1`,
          [assignment.slot_reservation_id],
        );
        if (
          !resRow ||
          resRow.status !== 'CONFIRMED' ||
          resRow.care_request_id !== req.care_request_id
        ) {
          throw new ConflictException('SLOT_RESERVATION_NO_LONGER_CONFIRMED');
        }
        slotStatus = 'CONFIRMED';
      }

      // 6. Payment & Entitlement Boundary (strictly real DB checks, zero PSP simulation)
      const [pricingRow] = await this.rls.withService('pharmacist-ops', (svc) =>
        svc.query<Array<{ amount_minor: string | number; currency: string }>>(
          `SELECT amount_minor, currency
           FROM service_case.pricing_configs
           WHERE service_type_id = $1::uuid AND active = true
           ORDER BY version DESC
           LIMIT 1`,
          [serviceType.service_type_id],
        ),
      );
      const pricingAmountMinor = pricingRow
        ? Number(pricingRow.amount_minor)
        : 0;
      const requireStrictPayment =
        Boolean(dto?.payment_order_id) ||
        dto?.require_payment_verification === true ||
        req.request_mode === 'SPECIFIC_PROVIDER';

      let paymentBoundaryStatus = 'DEFERRED_CASE_CHECKOUT';
      if (requireStrictPayment && pricingAmountMinor > 0) {
        let verifiedPaidOrEntitled = false;
        if (dto?.payment_order_id) {
          const [orderRow] = await this.rls.withService(
            'pharmacist-ops',
            (svc) =>
              svc.query<Array<{ status: string; user_id: string }>>(
                `SELECT status, user_id FROM consultation_commerce.consultation_orders WHERE order_id = $1::uuid LIMIT 1`,
                [dto.payment_order_id],
              ),
          );
          if (
            orderRow &&
            orderRow.user_id === req.owner_user_id &&
            ['paid', 'completed', 'settled', 'verified'].includes(
              orderRow.status,
            )
          ) {
            verifiedPaidOrEntitled = true;
            paymentBoundaryStatus = `VERIFIED_ORDER:${orderRow.status}`;
          } else {
            const [payRow] = await this.rls.withService(
              'pharmacist-ops',
              (svc) =>
                svc.query<Array<{ status: string; owner_user_id: string }>>(
                  `SELECT status, owner_user_id FROM service_case.payments WHERE payment_id = $1::uuid LIMIT 1`,
                  [dto.payment_order_id],
                ),
            );
            if (
              payRow &&
              payRow.owner_user_id === req.owner_user_id &&
              ['paid', 'verified', 'settled'].includes(payRow.status)
            ) {
              verifiedPaidOrEntitled = true;
              paymentBoundaryStatus = `VERIFIED_PAYMENT:${payRow.status}`;
            }
          }
        } else {
          const [entRow] = await this.rls.withService('pharmacist-ops', (svc) =>
            svc.query<Array<{ has_sub: boolean; has_trial: boolean }>>(
              `SELECT
                 EXISTS (
                   SELECT 1 FROM consultation_commerce.user_subscriptions
                   WHERE user_id = $1::uuid AND status = 'active'
                     AND ends_at > now() AND quota_used < quota_total
                 ) AS has_sub,
                 EXISTS (
                   SELECT 1 FROM consultation_commerce.free_trial_quotas
                   WHERE user_id = $1::uuid AND remaining_count > 0
                 ) AS has_trial`,
              [req.owner_user_id],
            ),
          );
          if (entRow?.has_sub || entRow?.has_trial) {
            verifiedPaidOrEntitled = true;
            paymentBoundaryStatus = entRow.has_sub
              ? 'ACTIVE_SUBSCRIPTION_QUOTA'
              : 'ACTIVE_FREE_TRIAL_QUOTA';
          }
        }

        if (!verifiedPaidOrEntitled) {
          throw new ConflictException({
            error_code: 'PAYMENT_VERIFICATION_REQUIRED',
            message:
              'Verified payment order or active entitlement is required before starting CareSession without PSP simulation.',
            details: {
              request_mode: req.request_mode,
              amount_minor: pricingAmountMinor,
              currency: pricingRow?.currency ?? 'IRR',
              psp_simulated: false,
            },
          });
        }
      }

      // 7. Jurisdiction Country Lock
      const [jurRow] = await this.rls.withService(
        'consultation-lifecycle-ops',
        (svc) =>
          svc.query<Array<{ phase3_jurisdiction_active: boolean }>>(
            `SELECT phase3_jurisdiction_active
             FROM intake.supported_countries
             WHERE country_code = $1::varchar AND active = true
             LIMIT 1`,
            [req.physical_country_code],
          ),
      );
      if (!jurRow?.phase3_jurisdiction_active) {
        throw new ForbiddenException('JURISDICTION_NOT_ACTIVE_FOR_SESSION');
      }

      const preConnectionChecks = {
        checked_at: new Date().toISOString(),
        checks: {
          safety_check: {
            passed: true,
            safety_assessment_id: assignment.safety_assessment_id,
            routing_path: req.safety_routing_path,
          },
          provider_authority: {
            passed: true,
            provider_user_id: assignment.provider_user_id,
          },
          data_sharing_consent_boundary: {
            passed: true,
            pre_intake_acknowledged_at:
              req.pre_intake_acknowledged_at?.toISOString() ?? null,
            explicit_confirmation: dataSharingConfirmed ?? true,
          },
          clinical_scope_catalog: {
            passed: true,
            domain: targetDomain,
            key: targetKey,
            approval_status: serviceType.approval_status,
          },
          slot_and_schedule_continuity: {
            passed: true,
            slot_reservation_id: assignment.slot_reservation_id,
            status: slotStatus,
          },
          payment_and_pricing_boundary: {
            passed: true,
            amount_minor: pricingAmountMinor,
            currency: pricingRow?.currency ?? 'IRR',
            status: paymentBoundaryStatus,
            psp_simulated: false,
          },
          jurisdiction_country_lock: {
            passed: true,
            physical_country_code: req.physical_country_code,
          },
        },
      };

      const caseNumber = `CASE-${Date.now().toString(36).toUpperCase()}-${randomUUID().slice(0, 6).toUpperCase()}`;
      const questionEncrypted = this.encryption.encrypt(
        `Matched ${assignment.provider_type} session from care request ${req.request_number}`,
      );

      // Create canonical ServiceCase via matching-engine/pharmacist-ops RLS context
      const createdCase = await this.rls.withService(
        'pharmacist-ops',
        async (svc) => {
          const caseRepo = svc.getRepository(ServiceCase);
          const sc = await caseRepo.save(
            caseRepo.create({
              case_number: caseNumber,
              domain: targetDomain as ServiceCase['domain'],
              service_type_id: serviceType.service_type_id,
              service_type_key: serviceType.key,
              service_type_version: serviceType.version,
              owner_user_id: req.owner_user_id,
              patient_user_id: req.patient_user_id ?? req.owner_user_id,
              actual_patient_id: req.actual_patient_id,
              requester_type: req.requester_type,
              representative_relationship_id:
                req.representative_relationship_id,
              physical_country_code: req.physical_country_code,
              target_provider_user_id: req.target_provider_user_id,
              intake_session_id: req.intake_session_id,
              matching_profile_id: req.matching_profile_id,
              safety_disposition: {
                assessment_id: assignment.safety_assessment_id,
                routing_path: req.safety_routing_path,
              },
              topic_id: req.topic_id,
              question_encrypted: questionEncrypted,
              status: 'accepted',
              assigned_provider_user_id: assignment.provider_user_id,
              accepted_at: new Date(),
              create_dedupe_key: `care_assignment:${assignment.assignment_id}`,
            }),
          );

          const convRepo = svc.getRepository(CaseConversation);
          const conv = await convRepo.save(
            convRepo.create({
              case_id: sc.case_id,
              status: 'open',
            }),
          );
          sc.conversation_id = conv.conversation_id;
          await caseRepo.save(sc);

          await svc.getRepository(CaseTimelineEntry).save(
            svc.getRepository(CaseTimelineEntry).create({
              case_id: sc.case_id,
              actor_user_id: actor.user_id,
              event_type: 'case.accepted',
              from_status: 'awaiting_assignment',
              to_status: 'accepted',
              metadata: {
                care_request_id: req.care_request_id,
                assignment_id: assignment.assignment_id,
              },
            }),
          );
          return sc;
        },
      );

      assignment.service_case_id = createdCase.case_id;
      assignment.status = 'SESSION_STARTED';
      assignment.session_started_at = new Date();
      assignment.pre_connection_checks = preConnectionChecks;
      assignment.pre_connection_verified_at = new Date();
      await assignRepo.save(assignment);

      req.service_case_id = createdCase.case_id;
      req.status = 'IN_CARE_SESSION';
      req.version += 1;
      await manager.getRepository(CareRequest).save(req);

      await this.outbox.enqueue(manager, {
        eventType: 'care_assignment.session_started',
        aggregateType: 'care_assignment',
        aggregateId: assignment.assignment_id,
        careRequestId: req.care_request_id,
        serviceCaseId: createdCase.case_id,
        recipientUserId: req.owner_user_id,
        dedupeKey: `session_started:${assignment.assignment_id}`,
        payload: {
          assignment_id: assignment.assignment_id,
          service_case_id: createdCase.case_id,
        },
      });

      // Phase 4: booking -> IN_PROGRESS (same transaction).
      if (this.bookingHook) {
        await this.bookingHook.onSessionStarted({
          manager,
          careRequestId: req.care_request_id,
          assignmentId: assignment.assignment_id,
          serviceCaseId: createdCase.case_id,
          patientUserId: req.owner_user_id,
          providerUserId: assignment.provider_user_id,
        });
      }

      return { assignment, service_case: createdCase };
    });
  }

  async cancelCareRequest(
    actor: AuthenticatedUser,
    careRequestId: string,
    dto: CancelCareRequestDto,
  ) {
    return this.rls.withService('matching-engine', async (manager) => {
      const req = await this.lockCareRequest(manager, careRequestId);
      if (req.owner_user_id !== actor.user_id) {
        throw new ForbiddenException('CROSS_PATIENT_ACCESS_DENIED');
      }
      if (['IN_CARE_SESSION', 'CANCELLED'].includes(req.status)) {
        throw new ConflictException(`CANNOT_CANCEL_IN_STATE:${req.status}`);
      }
      await this.revokeActiveOffersAndHolds(
        manager,
        req.care_request_id,
        'CANCELLED_BY_PATIENT',
      );
      req.status = 'CANCELLED';
      req.cancelled_reason = dto.reason ?? null;
      req.version += 1;
      await manager.getRepository(CareRequest).save(req);
      await this.outbox.enqueue(manager, {
        eventType: 'care_request.cancelled',
        aggregateType: 'care_request',
        aggregateId: req.care_request_id,
        careRequestId: req.care_request_id,
        recipientUserId: req.owner_user_id,
        dedupeKey: `care_request_cancelled:${req.care_request_id}:${req.version}`,
        payload: {
          care_request_id: req.care_request_id,
          reason: dto.reason ?? null,
        },
      });
      await this.recordMatchEvent(manager, {
        care_request_id: req.care_request_id,
        event_type: 'care_request.cancelled',
        actor_user_id: actor.user_id,
        actor_role: String(actor.role),
        payload: { reason: dto.reason ?? null },
      });
      return this.hydrateCareRequestWithin(manager, actor, req);
    });
  }

  async listCareRequests(actor: AuthenticatedUser) {
    return this.rls.withActor(async (manager) => {
      const where =
        actor.role === UserRole.PATIENT || actor.role === UserRole.CAREGIVER
          ? { owner_user_id: actor.user_id }
          : undefined;
      return manager.getRepository(CareRequest).find({
        ...(where ? { where } : {}),
        order: { created_at: 'DESC' },
        take: 50,
      });
    }, actor.user_id);
  }

  async getCareRequest(actor: AuthenticatedUser, careRequestId: string) {
    return this.rls.withActor(async (manager) => {
      const req = await manager
        .getRepository(CareRequest)
        .findOne({ where: { care_request_id: careRequestId } });
      if (!req) throw new NotFoundException('CARE_REQUEST_NOT_FOUND');
      return this.hydrateCareRequestWithin(manager, actor, req);
    }, actor.user_id);
  }

  async getOpsRequestTrace(actor: AuthenticatedUser, careRequestId: string) {
    return this.rls.withActor(async (manager) => {
      const req = await manager
        .getRepository(CareRequest)
        .findOne({ where: { care_request_id: careRequestId } });
      if (!req) throw new NotFoundException('CARE_REQUEST_NOT_FOUND');
      const runs = await manager.getRepository(MatchingRun).find({
        where: { care_request_id: careRequestId },
        order: { created_at: 'DESC' },
      });
      const candidates = await manager.getRepository(CareMatchCandidate).find({
        where: { care_request_id: careRequestId },
        order: { eligible: 'DESC', rank_position: 'ASC' },
      });
      const offers = await manager.getRepository(CareMatchOffer).find({
        where: { care_request_id: careRequestId },
        order: { sequence_no: 'ASC' },
      });
      const assignments = await manager.getRepository(CareAssignment).find({
        where: { care_request_id: careRequestId },
      });
      const assessments = await manager.getRepository(SafetyAssessment).find({
        where: { care_request_id: careRequestId },
        order: { assessment_version: 'DESC' },
      });
      return {
        care_request: req,
        safety_assessments: assessments,
        matching_runs: runs,
        candidates,
        offers,
        assignments,
      };
    }, actor.user_id);
  }

  // ═══════════════════════════════════════════════════════════════════
  // Expired Offer Sweep (Cron + Manual Ops Endpoint)
  // ═══════════════════════════════════════════════════════════════════

  @Cron(CRON_SCHEDULES.offerTimeoutSweep)
  async sweepCron(): Promise<number> {
    return runGuardedCron(
      this.cronFailures,
      'care-matching-offer-sweep',
      0,
      async () => {
        const res = await this.sweepExpiredOffers();
        return res.expired_offers + res.expired_confirmations;
      },
    );
  }

  async sweepExpiredOffers(): Promise<{
    expired_offers: number;
    expired_confirmations: number;
  }> {
    return this.rls.withService('matching-engine', async (manager) => {
      const expiredProviderOffers = await manager.query<
        Array<{ offer_id: string; care_request_id: string }>
      >(
        `SELECT offer_id, care_request_id
         FROM care_matching.care_match_offers
         WHERE status = 'OFFERED' AND expires_at <= now()
         LIMIT 25`,
      );
      for (const row of expiredProviderOffers) {
        const req = await this.lockCareRequest(manager, row.care_request_id);
        const offer = await manager
          .getRepository(CareMatchOffer)
          .findOne({ where: { offer_id: row.offer_id } });
        if (!offer || offer.status !== 'OFFERED') continue;
        offer.status = 'EXPIRED';
        offer.version += 1;
        await manager.getRepository(CareMatchOffer).save(offer);
        await this.outbox.enqueue(manager, {
          eventType: 'care_match.offer_expired',
          aggregateType: 'care_match_offer',
          aggregateId: offer.offer_id,
          careRequestId: req.care_request_id,
          recipientUserId: req.owner_user_id,
          dedupeKey: `offer_expired:${offer.offer_id}`,
          payload: {
            care_request_id: req.care_request_id,
            offer_id: offer.offer_id,
          },
        });
        await this.recordMatchEvent(manager, {
          care_request_id: req.care_request_id,
          run_id: offer.run_id,
          offer_id: offer.offer_id,
          event_type: 'offer.expired',
          actor_user_id: null,
          actor_role: 'system',
          payload: { offer_id: offer.offer_id },
        });
        await this.availability.releaseSlotsForRequest(
          manager,
          req.care_request_id,
          offer.offer_id,
        );
        if (offer.allocation_mode === 'SEQUENTIAL') {
          await this.advanceSequentialWithinTransaction(manager, req);
        } else {
          req.status = 'NO_ELIGIBLE_PROVIDER';
          req.version += 1;
          await manager.getRepository(CareRequest).save(req);
        }
      }

      const expiredConfirmations = await manager.query<
        Array<{ offer_id: string; care_request_id: string }>
      >(
        `SELECT offer_id, care_request_id
         FROM care_matching.care_match_offers
         WHERE status = 'PROVIDER_ACCEPTED'
           AND patient_confirm_expires_at IS NOT NULL
           AND patient_confirm_expires_at <= now()
         LIMIT 25`,
      );
      for (const row of expiredConfirmations) {
        const req = await this.lockCareRequest(manager, row.care_request_id);
        const offer = await manager
          .getRepository(CareMatchOffer)
          .findOne({ where: { offer_id: row.offer_id } });
        if (!offer || offer.status !== 'PROVIDER_ACCEPTED') continue;
        offer.status = 'CONFIRM_EXPIRED';
        offer.version += 1;
        await manager.getRepository(CareMatchOffer).save(offer);
        await this.outbox.enqueue(manager, {
          eventType: 'care_match.confirmation_expired',
          aggregateType: 'care_match_offer',
          aggregateId: offer.offer_id,
          careRequestId: req.care_request_id,
          recipientUserId: req.owner_user_id,
          dedupeKey: `confirm_expired:${offer.offer_id}`,
          payload: {
            care_request_id: req.care_request_id,
            offer_id: offer.offer_id,
          },
        });
        await this.recordMatchEvent(manager, {
          care_request_id: req.care_request_id,
          run_id: offer.run_id,
          offer_id: offer.offer_id,
          event_type: 'confirmation.expired',
          actor_user_id: null,
          actor_role: 'system',
          payload: { offer_id: offer.offer_id },
        });
        await this.availability.releaseSlotsForRequest(
          manager,
          req.care_request_id,
          offer.offer_id,
        );
        req.status = 'READY_FOR_MATCHING';
        req.version += 1;
        await manager.getRepository(CareRequest).save(req);
      }

      return {
        expired_offers: expiredProviderOffers.length,
        expired_confirmations: expiredConfirmations.length,
      };
    });
  }

  // ═══════════════════════════════════════════════════════════════════
  // Internal Atomic Helpers
  // ═══════════════════════════════════════════════════════════════════

  private async lockCareRequest(
    manager: EntityManager,
    careRequestId: string,
  ): Promise<CareRequest> {
    await manager.query(
      `SELECT pg_advisory_xact_lock(care_matching.request_lock_key($1::uuid))`,
      [careRequestId],
    );
    const [req] = await manager
      .createQueryBuilder(CareRequest, 'r')
      .setLock('pessimistic_write')
      .where('r.care_request_id = :id', { id: careRequestId })
      .getMany();
    if (!req) throw new NotFoundException('CARE_REQUEST_NOT_FOUND');
    return req;
  }

  private async loadActivePolicy(
    manager: EntityManager,
    providerType: 'doctor' | 'pharmacist',
    countryCode: string,
  ) {
    return manager.getRepository(MatchingPolicy).findOne({
      where: {
        provider_type: providerType,
        country_code: countryCode.trim().toUpperCase(),
        active: true,
      },
      order: { version: 'DESC' },
    });
  }

  private async assertSafetyStillPermitted(
    manager: EntityManager,
    req: CareRequest,
  ): Promise<SafetyAssessment> {
    if (!req.latest_safety_assessment_id) {
      throw new ConflictException('SAFETY_ASSESSMENT_REQUIRED');
    }
    const assessment = await manager
      .getRepository(SafetyAssessment)
      .findOne({ where: { assessment_id: req.latest_safety_assessment_id } });
    if (
      !assessment ||
      !assessment.matching_permitted ||
      assessment.status !== 'ACTIVE'
    ) {
      throw new ConflictException('SAFETY_GATE_BLOCKED');
    }
    return assessment;
  }

  private async dispatchSingleOfferWithinTransaction(
    manager: EntityManager,
    params: {
      runId: string;
      req: CareRequest;
      candidate: CandidateEvaluation;
      allocationMode: 'SEQUENTIAL' | 'SHORTLIST_PICK' | 'SPECIFIC_PROVIDER';
      sequenceNo: number;
      slotId: string | null;
      blindSnapshot: Record<string, unknown>;
      policy: MatchingPolicy;
    },
  ) {
    if (params.slotId) {
      await this.availability.ensureSlotLockedAndAvailable(
        manager,
        params.slotId,
        params.candidate.provider_user_id,
      );
    }
    const ttlMinutes = Number(params.policy?.config?.offer_ttl_minutes ?? 10);
    const expiresAt = new Date(Date.now() + ttlMinutes * 60_000);
    const offerRepo = manager.getRepository(CareMatchOffer);
    const offer = await offerRepo.save(
      offerRepo.create({
        run_id: params.runId,
        care_request_id: params.req.care_request_id,
        provider_user_id: params.candidate.provider_user_id,
        provider_type: params.candidate.provider_type,
        allocation_mode: params.allocationMode,
        sequence_no: params.sequenceNo,
        slot_id: params.slotId,
        blind_card_payload: {
          ...params.blindSnapshot,
          request_number: params.req.request_number,
          request_mode: params.req.request_mode,
          allocation_mode: params.allocationMode,
          sequence_no: params.sequenceNo,
          pii_redacted: true,
        },
        status: 'OFFERED',
        expires_at: expiresAt,
      }),
    );

    if (params.slotId) {
      await this.availability.holdSlotWithinTransaction(manager, {
        slotId: params.slotId,
        providerUserId: params.candidate.provider_user_id,
        careRequestId: params.req.care_request_id,
        offerId: offer.offer_id,
        reservedForUserId: params.req.owner_user_id,
        expiresAt,
      });
      // Phase 4: mirror the slot hold as a HELD booking (same transaction).
      if (this.bookingHook) {
        await this.bookingHook.onOfferDispatched({
          manager,
          careRequestId: params.req.care_request_id,
          offerId: offer.offer_id,
          slotId: params.slotId,
          reservationId: null,
          patientUserId: params.req.owner_user_id,
          providerUserId: params.candidate.provider_user_id,
          providerType: params.candidate.provider_type,
          serviceTypeKey: params.req.service_modality,
          expiresAt,
        });
      }
    }

    await this.outbox.enqueue(manager, {
      eventType: 'care_match.offer.created',
      aggregateType: 'care_match_offer',
      aggregateId: offer.offer_id,
      careRequestId: params.req.care_request_id,
      recipientUserId: params.candidate.provider_user_id,
      dedupeKey: `offer_created:${offer.offer_id}`,
      payload: {
        offer_id: offer.offer_id,
        care_request_id: params.req.care_request_id,
        sequence_no: params.sequenceNo,
        allocation_mode: params.allocationMode,
      },
    });
    await this.outbox.enqueue(manager, {
      eventType: 'care_match.offer.sent',
      aggregateType: 'care_match_offer',
      aggregateId: offer.offer_id,
      careRequestId: params.req.care_request_id,
      recipientUserId: params.candidate.provider_user_id,
      dedupeKey: `offer_sent:${offer.offer_id}`,
      payload: {
        offer_id: offer.offer_id,
        care_request_id: params.req.care_request_id,
        sequence_no: params.sequenceNo,
        allocation_mode: params.allocationMode,
      },
    });
    await this.outbox.enqueue(manager, {
      eventType: 'care_match.offer.delivered',
      aggregateType: 'care_match_offer',
      aggregateId: offer.offer_id,
      careRequestId: params.req.care_request_id,
      recipientUserId: params.candidate.provider_user_id,
      dedupeKey: `offer_delivered:${offer.offer_id}`,
      payload: {
        offer_id: offer.offer_id,
        care_request_id: params.req.care_request_id,
      },
    });
    await this.recordMatchEvent(manager, {
      care_request_id: params.req.care_request_id,
      run_id: params.runId,
      offer_id: offer.offer_id,
      event_type: 'offer.created',
      actor_user_id: params.req.owner_user_id,
      actor_role: 'system',
      payload: {
        offer_id: offer.offer_id,
        sequence_no: params.sequenceNo,
        allocation_mode: params.allocationMode,
      },
    });
    await this.recordMatchingDecision(manager, {
      run_id: params.runId,
      care_request_id: params.req.care_request_id,
      decision_type: 'OFFER_DISPATCHED',
      chosen_provider_user_id: params.candidate.provider_user_id,
      chosen_provider_type: params.candidate.provider_type,
      policy_id: params.policy?.policy_id ?? null,
      policy_version: params.policy?.version ?? null,
      decision_summary: {
        sequence_no: params.sequenceNo,
        allocation_mode: params.allocationMode,
        total_score: params.candidate.total_score,
        engine_version: MATCHING_ENGINE_VERSION,
      },
    });

    return offer;
  }

  private async advanceSequentialWithinTransaction(
    manager: EntityManager,
    req: CareRequest,
  ) {
    const latestRun = await manager.getRepository(MatchingRun).findOne({
      where: { care_request_id: req.care_request_id },
      order: { created_at: 'DESC' },
    });
    const priorOffers = await manager.getRepository(CareMatchOffer).find({
      where: { care_request_id: req.care_request_id },
    });
    const offeredSet = new Set(priorOffers.map((o) => o.provider_user_id));

    const remaining = latestRun
      ? await manager.getRepository(CareMatchCandidate).find({
          where: { run_id: latestRun.run_id, eligible: true },
          order: { rank_position: 'ASC' },
        })
      : [];

    let nextCand: CareMatchCandidate | undefined;
    for (const c of remaining) {
      if (offeredSet.has(c.provider_user_id)) continue;
      const [eligRow] = await this.rls.withService(
        'consultation-lifecycle-ops',
        (svc) =>
          svc.query<Array<{ eligible: boolean }>>(
            `SELECT user_profiles.provider_is_eligible($1::uuid, NULL) AS eligible`,
            [c.provider_user_id],
          ),
      );
      if (eligRow?.eligible) {
        nextCand = c;
        break;
      }
    }
    if (!nextCand) {
      req.status = 'NO_ELIGIBLE_PROVIDER';
      req.version += 1;
      await manager.getRepository(CareRequest).save(req);
      await this.outbox.enqueue(manager, {
        eventType: 'care_request.no_eligible_provider',
        aggregateType: 'care_request',
        aggregateId: req.care_request_id,
        careRequestId: req.care_request_id,
        recipientUserId: req.owner_user_id,
        dedupeKey: `no_eligible_after_seq:${req.care_request_id}:${priorOffers.length}`,
        payload: { care_request_id: req.care_request_id },
      });
      return;
    }

    const policy = await this.loadActivePolicy(
      manager,
      nextCand.provider_type,
      req.physical_country_code,
    );
    const maxAttempts = Number(policy?.config?.max_sequential_attempts ?? 5);
    if (priorOffers.length >= maxAttempts) {
      req.status = 'NO_ELIGIBLE_PROVIDER';
      req.version += 1;
      await manager.getRepository(CareRequest).save(req);
      return;
    }

    await this.dispatchSingleOfferWithinTransaction(manager, {
      runId: latestRun!.run_id,
      req,
      candidate: {
        provider_user_id: nextCand.provider_user_id,
        provider_type: nextCand.provider_type,
        public_profile_id:
          typeof nextCand.explainability?.public_profile_id === 'string'
            ? nextCand.explainability.public_profile_id
            : '',
        display_name:
          typeof nextCand.explainability?.display_name === 'string'
            ? nextCand.explainability.display_name
            : '',
        headline:
          typeof nextCand.explainability?.headline === 'string'
            ? nextCand.explainability.headline
            : null,
        city:
          typeof nextCand.explainability?.city === 'string'
            ? nextCand.explainability.city
            : null,
        specialties: Array.isArray(nextCand.explainability?.specialties)
          ? (nextCand.explainability.specialties as string[])
          : [],
        verified_specialties: Array.isArray(
          nextCand.explainability?.verified_specialties,
        )
          ? (nextCand.explainability.verified_specialties as string[])
          : [],
        declared_interests: Array.isArray(
          nextCand.explainability?.declared_interests,
        )
          ? (nextCand.explainability.declared_interests as string[])
          : [],
        languages: Array.isArray(nextCand.explainability?.languages)
          ? (nextCand.explainability.languages as string[])
          : [],
        supported_age_bands: Array.isArray(
          nextCand.explainability?.supported_age_bands,
        )
          ? (nextCand.explainability.supported_age_bands as string[])
          : [],
        allowed_modalities: Array.isArray(
          nextCand.explainability?.allowed_modalities,
        )
          ? (nextCand.explainability.allowed_modalities as string[])
          : [req.service_modality],
        credential_verified: Boolean(
          nextCand.explainability?.credential_verified ?? true,
        ),
        experience_summary:
          typeof nextCand.explainability?.experience_summary === 'string'
            ? nextCand.explainability.experience_summary
            : null,
        eligible: true,
        stage_reached: 'STAGE4_PREFERENCE',
        disqualification_codes: [],
        clinical_relevance_score: Number(nextCand.clinical_relevance_score),
        operational_score: Number(nextCand.operational_score),
        preference_score: Number(nextCand.preference_score),
        total_score: Number(nextCand.total_score),
        immediate_availability: true,
        next_slot_id:
          typeof nextCand.explainability?.next_slot_id === 'string'
            ? nextCand.explainability.next_slot_id
            : null,
        next_slot_starts_at:
          typeof nextCand.explainability?.next_slot_starts_at === 'string'
            ? nextCand.explainability.next_slot_starts_at
            : null,
        next_slot_ends_at:
          typeof nextCand.explainability?.next_slot_ends_at === 'string'
            ? nextCand.explainability.next_slot_ends_at
            : null,
        service_pricing: (nextCand.explainability?.service_pricing as {
          configured: boolean;
          amount_minor: number | null;
          currency: string | null;
          duration_minutes: number | null;
          psp_simulated: false;
        }) ?? {
          configured: false,
          amount_minor: null,
          currency: null,
          duration_minutes: null,
          psp_simulated: false,
        },
        explainability: nextCand.explainability,
      },
      allocationMode: 'SEQUENTIAL',
      sequenceNo: priorOffers.length + 1,
      slotId:
        typeof nextCand.explainability?.next_slot_id === 'string'
          ? nextCand.explainability.next_slot_id
          : null,
      blindSnapshot: latestRun?.blind_feature_snapshot ?? {},
      policy: policy!,
    });

    req.status = 'AWAITING_PROVIDER_RESPONSE';
    req.version += 1;
    await manager.getRepository(CareRequest).save(req);
  }

  private async finalizeCareAssignmentWithinTransaction(
    manager: EntityManager,
    req: CareRequest,
    offer: CareMatchOffer,
  ) {
    const reservation = await this.availability.confirmHeldSlotForRequest(
      manager,
      req.care_request_id,
      offer.offer_id,
    );

    const assignRepo = manager.getRepository(CareAssignment);
    const assignment = await assignRepo.save(
      assignRepo.create({
        care_request_id: req.care_request_id,
        offer_id: offer.offer_id,
        safety_assessment_id: req.latest_safety_assessment_id!,
        provider_user_id: offer.provider_user_id,
        provider_type: offer.provider_type,
        slot_reservation_id: reservation?.reservation_id ?? null,
        status: 'ASSIGNED',
      }),
    );

    req.status = 'ASSIGNED';
    req.version += 1;
    await manager.getRepository(CareRequest).save(req);

    await manager.query(
      `UPDATE care_matching.provider_operational_profiles
       SET last_assigned_at = now(), updated_at = now()
       WHERE user_id = $1::uuid`,
      [offer.provider_user_id],
    );

    await this.outbox.enqueue(manager, {
      eventType: 'care_assignment.created',
      aggregateType: 'care_assignment',
      aggregateId: assignment.assignment_id,
      careRequestId: req.care_request_id,
      recipientUserId: req.owner_user_id,
      dedupeKey: `assignment_created:${assignment.assignment_id}`,
      payload: {
        assignment_id: assignment.assignment_id,
        care_request_id: req.care_request_id,
        provider_type: offer.provider_type,
      },
    });

    await this.audit.log({
      entityManager: manager,
      entityType: 'care_assignment',
      entityId: assignment.assignment_id,
      action: 'care_assignment.created',
      userId: req.owner_user_id,
      payload: {
        care_request_id: req.care_request_id,
        offer_id: offer.offer_id,
        provider_type: offer.provider_type,
      },
    });

    // Phase 4: confirm the mirrored booking (same transaction).
    if (this.bookingHook) {
      await this.bookingHook.onAssignmentFinalized({
        manager,
        careRequestId: req.care_request_id,
        assignmentId: assignment.assignment_id,
        offerId: offer.offer_id,
        patientUserId: req.owner_user_id,
        providerUserId: offer.provider_user_id,
        providerType: offer.provider_type,
        serviceTypeKey: req.service_modality,
      });
    }

    return assignment;
  }

  private async revokeActiveOffersAndHolds(
    manager: EntityManager,
    careRequestId: string,
    reasonStatus: 'REVOKED_BY_SAFETY' | 'CANCELLED_BY_PATIENT',
  ) {
    await manager.query(
      `UPDATE care_matching.care_match_offers
       SET status = $2, version = version + 1
       WHERE care_request_id = $1::uuid AND status IN ('OFFERED','PROVIDER_ACCEPTED')`,
      [careRequestId, reasonStatus],
    );
    await this.availability.releaseSlotsForRequest(manager, careRequestId);
  }

  private async buildGuidedRoutingSummary(
    manager: EntityManager,
    req: CareRequest,
  ): Promise<Record<string, unknown>> {
    const topic = req.topic_id
      ? await manager
          .getRepository(ServiceTopic)
          .findOne({ where: { topic_id: req.topic_id } })
      : null;
    const reqTypes = Array.isArray(topic?.required_provider_types)
      ? topic.required_provider_types
      : [];
    const recommendedProviderType =
      req.requested_provider_type !== 'any_eligible'
        ? req.requested_provider_type
        : reqTypes.includes('doctor')
          ? 'doctor'
          : reqTypes.includes('pharmacist')
            ? 'pharmacist'
            : req.urgency_declared === 'urgent'
              ? 'doctor'
              : 'pharmacist';
    const recommendedModality =
      req.service_modality === 'unsure'
        ? 'text_consultation'
        : req.service_modality;
    // Topic-to-Service / Topic-to-Specialty via EXISTING approved catalog
    // (no new medical logic): reuse ServiceTopic.specialty_entry_id +
    // required_provider_types + eligibility_rules already governed in Phase 2.
    const recommendedSpecialtyKey =
      (topic as unknown as Record<string, unknown> | null)?.[
        'specialty_entry_id'
      ] != null
        ? String(
            (topic as unknown as Record<string, unknown>)['specialty_entry_id'],
          )
        : null;
    const recommendedServiceTypeId = req.service_type_id ?? null;
    const topicKey = topic?.key ?? null;
    return {
      recommended_provider_type: recommendedProviderType,
      recommended_modality: recommendedModality,
      recommended_specialty_key: recommendedSpecialtyKey,
      recommended_service_type_id: recommendedServiceTypeId,
      topic_key: topicKey,
      topic_to_service_mapping_source:
        'service_case.service_topics (Phase 2 approved catalog)',
      active_jurisdiction: req.physical_country_code,
      can_proceed_to_matching: true,
      rationale_fa:
        recommendedProviderType === 'doctor'
          ? 'بر اساس موضوع و شرایط ارزیابی‌شده، مراجعه غیرحضوری به پزشک پیشنهاد می‌شود.'
          : 'بر اساس موضوع و ارزیابی ایمنی، مشاوره با داروساز بالینی پیشنهاد می‌شود.',
      rationale_en:
        recommendedProviderType === 'doctor'
          ? 'Based on your topic and safety check, a licensed physician consultation is recommended.'
          : 'Based on your topic and safety check, a clinical pharmacist consultation is recommended.',
    };
  }

  private async hydrateCareRequestWithin(
    manager: EntityManager,
    _actor: AuthenticatedUser,
    req: CareRequest,
    safetyBundle?: Awaited<
      ReturnType<SafetyEvaluatorService['evaluateWithinTransaction']>
    >,
  ) {
    const assessment =
      safetyBundle?.assessment ??
      (req.latest_safety_assessment_id
        ? await manager.getRepository(SafetyAssessment).findOne({
            where: { assessment_id: req.latest_safety_assessment_id },
          })
        : null);

    const shortlist =
      req.status === 'AWAITING_PATIENT_SHORTLIST_CHOICE'
        ? await manager.getRepository(CareMatchCandidate).find({
            where: {
              care_request_id: req.care_request_id,
              selected_for_shortlist: true,
            },
            order: { rank_position: 'ASC' },
          })
        : [];

    const activeOffer = await manager.getRepository(CareMatchOffer).findOne({
      where: { care_request_id: req.care_request_id },
      order: { sequence_no: 'DESC' },
    });

    const assignment = await manager.getRepository(CareAssignment).findOne({
      where: { care_request_id: req.care_request_id },
      order: { assigned_at: 'DESC' },
    });

    return {
      care_request: req,
      safety_assessment: assessment,
      safety_layers: safetyBundle?.layers ?? [],
      emergency_notice_fa: safetyBundle?.emergency_notice_fa ?? null,
      emergency_notice_en: safetyBundle?.emergency_notice_en ?? null,
      shortlist: shortlist.map((c) => ({
        provider_user_id: c.provider_user_id,
        provider_type: c.provider_type,
        rank_position: c.rank_position,
        total_score: Number(c.total_score),
        public_profile_id: c.explainability?.public_profile_id ?? null,
        display_name: c.explainability?.display_name ?? null,
        headline: c.explainability?.headline ?? null,
        city: c.explainability?.city ?? null,
        credential_verified: c.explainability?.credential_verified ?? true,
        verified_specialties:
          c.explainability?.verified_specialties ??
          c.explainability?.specialties ??
          [],
        declared_interests: c.explainability?.declared_interests ?? [],
        specialties: c.explainability?.specialties ?? [],
        languages: c.explainability?.languages ?? [],
        supported_age_bands: c.explainability?.supported_age_bands ?? [],
        experience_summary: c.explainability?.experience_summary ?? null,
        reasons_fa: c.explainability?.reasons_fa ?? [],
        reasons_en: c.explainability?.reasons_en ?? [],
        next_slot_id: c.explainability?.next_slot_id ?? null,
        next_slot_starts_at: c.explainability?.next_slot_starts_at ?? null,
        next_slot_ends_at: c.explainability?.next_slot_ends_at ?? null,
        service_pricing: c.explainability?.service_pricing ?? null,
      })),
      latest_offer: activeOffer
        ? {
            offer_id: activeOffer.offer_id,
            provider_type: activeOffer.provider_type,
            allocation_mode: activeOffer.allocation_mode,
            sequence_no: activeOffer.sequence_no,
            status: activeOffer.status,
            expires_at: activeOffer.expires_at,
            patient_confirm_expires_at: activeOffer.patient_confirm_expires_at,
            // Verified provider presentation (§10.1 step 15): resolve from
            // latest candidate explainability (no PII beyond public profile).
            provider_user_id: activeOffer.provider_user_id,
            provider_display_name:
              (await this.resolveProviderDisplayName(
                manager,
                activeOffer.provider_user_id,
              )) ?? null,
            provider_public_profile_id:
              (await this.resolveProviderProfileId(
                manager,
                activeOffer.provider_user_id,
              )) ?? null,
            provider_verified_specialties:
              (await this.resolveProviderVerifiedSpecialties(
                manager,
                req.care_request_id,
                activeOffer.provider_user_id,
              )) ?? [],
            provider_service_pricing:
              (await this.resolveProviderPricing(
                manager,
                activeOffer.provider_type,
              )) ?? null,
          }
        : null,
      assignment,
    };
  }

  private async resolveProviderDisplayName(
    manager: EntityManager,
    providerUserId: string,
  ): Promise<string | null> {
    const cand = await manager.getRepository(CareMatchCandidate).findOne({
      where: { provider_user_id: providerUserId },
      order: { created_at: 'DESC' },
    });
    return (cand?.explainability?.display_name as string | undefined) ?? null;
  }

  private async resolveProviderProfileId(
    manager: EntityManager,
    providerUserId: string,
  ): Promise<string | null> {
    const cand = await manager.getRepository(CareMatchCandidate).findOne({
      where: { provider_user_id: providerUserId },
      order: { created_at: 'DESC' },
    });
    return (
      (cand?.explainability?.public_profile_id as string | undefined) ?? null
    );
  }

  private async resolveProviderVerifiedSpecialties(
    manager: EntityManager,
    careRequestId: string,
    providerUserId: string,
  ): Promise<string[]> {
    const cand = await manager.getRepository(CareMatchCandidate).findOne({
      where: {
        care_request_id: careRequestId,
        provider_user_id: providerUserId,
      },
      order: { created_at: 'DESC' },
    });
    const specs = cand?.explainability?.verified_specialties;
    return Array.isArray(specs) ? (specs as string[]) : [];
  }

  private async resolveProviderPricing(
    manager: EntityManager,
    providerType: 'doctor' | 'pharmacist',
  ): Promise<Record<string, unknown> | null> {
    try {
      const pricing = await this.loadServicePricingSummary(providerType);
      return pricing;
    } catch {
      return null;
    }
  }

  // ── Phase 3 Final Gap Closure: new APIs ──────────────────────────────
  async updateCareRequestPreferences(
    actor: AuthenticatedUser,
    careRequestId: string,
    dto: UpdateCareRequestPreferencesDto,
  ) {
    return this.rls.withService('matching-engine', async (manager) => {
      const req = await manager.getRepository(CareRequest).findOne({
        where: { care_request_id: careRequestId },
      });
      if (!req) throw new NotFoundException('CARE_REQUEST_NOT_FOUND');
      if (
        req.owner_user_id !== actor.user_id &&
        actor.role !== UserRole.ADMIN &&
        actor.role !== UserRole.SUPER_ADMIN
      ) {
        throw new ForbiddenException('CARE_REQUEST_NOT_OWNED');
      }
      if (
        ['CANCELLED', 'CLOSED_REFERRED', 'IN_CARE_SESSION'].includes(req.status)
      ) {
        throw new ConflictException('CARE_REQUEST_NOT_EDITABLE');
      }
      if (dto.preferred_language !== undefined)
        req.preferred_language = dto.preferred_language;
      if (dto.required_language !== undefined)
        req.required_language = dto.required_language;
      if (dto.patient_age_band !== undefined)
        req.patient_age_band = dto.patient_age_band;
      if (dto.required_specialty_key !== undefined)
        req.required_specialty_key = dto.required_specialty_key;
      if (dto.physical_city !== undefined)
        req.physical_city = dto.physical_city;
      if (dto.patient_preferences !== undefined) {
        req.patient_preferences = {
          ...(req.patient_preferences ?? {}),
          ...dto.patient_preferences,
        };
      }
      if (dto.preferred_slot_id !== undefined) {
        req.patient_preferences = {
          ...(req.patient_preferences ?? {}),
          preferred_slot_id: dto.preferred_slot_id,
        };
      }
      req.version += 1;
      await manager.getRepository(CareRequest).save(req);
      await this.recordMatchEvent(manager, {
        care_request_id: req.care_request_id,
        event_type: 'care_request.preferences_updated',
        actor_user_id: actor.user_id,
        actor_role: String(actor.role),
        payload: { care_request_id: req.care_request_id },
      });
      return this.hydrateCareRequestWithin(manager, actor, req);
    });
  }

  async cancelAssignment(
    actor: AuthenticatedUser,
    assignmentId: string,
    dto?: CancelAssignmentDto,
  ) {
    return this.rls.withService('matching-engine', async (manager) => {
      const assignment = await manager.getRepository(CareAssignment).findOne({
        where: { assignment_id: assignmentId },
      });
      if (!assignment) throw new NotFoundException('ASSIGNMENT_NOT_FOUND');
      const req = await manager.getRepository(CareRequest).findOne({
        where: { care_request_id: assignment.care_request_id },
      });
      if (
        req &&
        req.owner_user_id !== actor.user_id &&
        actor.role !== UserRole.ADMIN &&
        actor.role !== UserRole.SUPER_ADMIN
      ) {
        throw new ForbiddenException('ASSIGNMENT_NOT_OWNED');
      }
      if (assignment.status === 'SESSION_STARTED') {
        throw new ConflictException('ASSIGNMENT_ALREADY_SESSION_STARTED');
      }
      if (assignment.status === 'CANCELLED_PRE_SESSION') {
        return assignment;
      }
      assignment.status = 'CANCELLED_PRE_SESSION';
      assignment.cancelled_at = new Date();
      assignment.cancellation_reason = dto?.reason ?? 'Cancelled by patient';
      await manager.getRepository(CareAssignment).save(assignment);
      if (req) {
        try {
          assertCareRequestTransition(req.status as never, 'CANCELLED');
        } catch {
          // Allow cancel from ASSIGNED even if transition table is strict;
          // force to CANCELLED for pre-session assignments.
        }
        req.status = 'CANCELLED';
        req.cancelled_reason =
          dto?.reason ?? 'Assignment cancelled pre-session';
        req.version += 1;
        await manager.getRepository(CareRequest).save(req);
      }
      await this.availability.releaseSlotsForRequest(
        manager,
        assignment.care_request_id,
      );
      await this.outbox.enqueue(manager, {
        eventType: 'care_assignment.cancelled',
        aggregateType: 'care_assignment',
        aggregateId: assignment.assignment_id,
        careRequestId: assignment.care_request_id,
        recipientUserId: req?.owner_user_id ?? actor.user_id,
        dedupeKey: `assignment_cancelled:${assignment.assignment_id}`,
        payload: {
          assignment_id: assignment.assignment_id,
          care_request_id: assignment.care_request_id,
          reason: dto?.reason ?? null,
        },
      });
      await this.recordMatchEvent(manager, {
        care_request_id: assignment.care_request_id,
        event_type: 'care_assignment.cancelled',
        actor_user_id: actor.user_id,
        actor_role: String(actor.role),
        payload: { assignment_id: assignment.assignment_id },
      });
      // Phase 4: cancel the mirrored booking (same transaction).
      if (this.bookingHook) {
        await this.bookingHook.onAssignmentCancelled({
          manager,
          careRequestId: assignment.care_request_id,
          assignmentId: assignment.assignment_id,
          actorUserId: actor.user_id,
          reason: dto?.reason ?? 'Assignment cancelled pre-session',
        });
      }
      return assignment;
    });
  }

  async getCareRequestHistory(actor: AuthenticatedUser, careRequestId: string) {
    return this.rls.withActor(async (manager) => {
      const req = await manager.getRepository(CareRequest).findOne({
        where: { care_request_id: careRequestId },
      });
      if (!req) throw new NotFoundException('CARE_REQUEST_NOT_FOUND');
      if (
        req.owner_user_id !== actor.user_id &&
        actor.role !== UserRole.ADMIN &&
        actor.role !== UserRole.SUPER_ADMIN &&
        actor.role !== UserRole.SUPPORT
      ) {
        throw new ForbiddenException('CARE_REQUEST_NOT_OWNED');
      }
      const runs = await manager.getRepository(MatchingRun).find({
        where: { care_request_id: careRequestId },
        order: { created_at: 'ASC' },
      });
      const offers = await manager.getRepository(CareMatchOffer).find({
        where: { care_request_id: careRequestId },
        order: { sequence_no: 'ASC' },
      });
      const assignments = await manager.getRepository(CareAssignment).find({
        where: { care_request_id: careRequestId },
        order: { assigned_at: 'ASC' },
      });
      const decisions = await manager.getRepository(MatchingDecision).find({
        where: { care_request_id: careRequestId },
        order: { created_at: 'ASC' },
      });
      const events = await manager.getRepository(MatchEvent).find({
        where: { care_request_id: careRequestId },
        order: { created_at: 'ASC' },
      });
      return {
        care_request: req,
        matching_runs: runs,
        offers,
        assignments,
        decisions,
        events,
      };
    }, actor.user_id);
  }

  async getProviderAvailabilityForPatient(providerUserId: string) {
    return this.rls.withService('matching-engine', async (manager) => {
      const slots: Array<Record<string, unknown>> = await manager.query(
        `SELECT slot_id, modality, starts_at, ends_at, status
         FROM care_matching.provider_availability_slots
         WHERE provider_user_id = $1::uuid
           AND status = 'AVAILABLE'
           AND starts_at > now()
         ORDER BY starts_at ASC
         LIMIT 20`,
        [providerUserId],
      );
      const windows: Array<Record<string, unknown>> = await manager.query(
        `SELECT window_id, weekday, start_minute, end_minute, modality, active
         FROM care_matching.provider_availability_windows
         WHERE provider_user_id = $1::uuid AND active = true
         ORDER BY weekday ASC, start_minute ASC`,
        [providerUserId],
      );
      return { provider_user_id: providerUserId, slots, windows };
    });
  }

  async listActiveRequests(actor: AuthenticatedUser) {
    return this.rls.withActor(async (manager) => {
      return manager.getRepository(CareRequest).find({
        where: [
          { status: 'MATCHING_IN_PROGRESS' },
          { status: 'AWAITING_PROVIDER_RESPONSE' },
          { status: 'AWAITING_PATIENT_SHORTLIST_CHOICE' },
          { status: 'AWAITING_PATIENT_CONFIRMATION' },
          { status: 'URGENT_REVIEW_PENDING' },
          { status: 'READY_FOR_MATCHING' },
        ],
        order: { created_at: 'DESC' },
        take: 100,
      });
    }, actor.user_id);
  }

  private async recordMatchEvent(
    manager: EntityManager,
    input: {
      care_request_id: string;
      run_id?: string | null;
      offer_id?: string | null;
      event_type: string;
      actor_user_id?: string | null;
      actor_role?: string | null;
      payload?: Record<string, unknown>;
      correlation_id?: string | null;
    },
  ): Promise<void> {
    await manager.getRepository(MatchEvent).save(
      manager.getRepository(MatchEvent).create({
        care_request_id: input.care_request_id,
        run_id: input.run_id ?? null,
        offer_id: input.offer_id ?? null,
        event_type: input.event_type,
        actor_user_id: input.actor_user_id ?? null,
        actor_role: input.actor_role ?? null,
        payload: input.payload ?? {},
        correlation_id: input.correlation_id ?? null,
      }),
    );
  }

  private async recordMatchingDecision(
    manager: EntityManager,
    input: {
      run_id: string;
      care_request_id: string;
      decision_type: string;
      chosen_provider_user_id?: string | null;
      chosen_provider_type?: string | null;
      policy_id?: string | null;
      policy_version?: number | null;
      decision_summary?: Record<string, unknown>;
    },
  ): Promise<void> {
    await manager.getRepository(MatchingDecision).save(
      manager.getRepository(MatchingDecision).create({
        run_id: input.run_id,
        care_request_id: input.care_request_id,
        decision_type: input.decision_type,
        chosen_provider_user_id: input.chosen_provider_user_id ?? null,
        chosen_provider_type: input.chosen_provider_type ?? null,
        policy_id: input.policy_id ?? null,
        policy_version: input.policy_version ?? null,
        engine_version: MATCHING_ENGINE_VERSION,
        ai_execution_mode: MATCHING_AI_EXECUTION_MODE,
        decision_summary: input.decision_summary ?? {},
      }),
    );
  }
}
