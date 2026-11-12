import { currentProviderAuthorityWithin } from '../../security/services/provider-authority.service';
import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { DateTime } from 'luxon';
import { EntityManager } from 'typeorm';
import { User } from '../../../entities/auth/user.entity';
import { Pharmacist } from '../../../entities/user-profiles/pharmacist.entity';
import { UserRole } from '../../auth/enums/user-role.enum';

import { ServiceCase } from '../../service-case/entities/service-case.entity';
import { ServicePolicy } from '../../service-case/entities/service-catalog.entity';
import {
  PharmacistAvailability,
  PharmacistCapability,
  PharmacistCredential,
  PharmacistServiceProfile,
} from '../entities/pharmacist.entity';
import {
  PHARMACIST_DOMAIN,
  requiredObject,
  requiredPositiveInt,
  requiredString,
} from '../../service-case/services/helpers';

const OPEN_STATUSES = [
  'awaiting_assignment',
  'accepted',
  'awaiting_patient',
  'in_consultation',
  'answered',
  'referred',
] as const;

export interface EligibilityResult {
  eligible: boolean;
  score: number;
  disqualificationCode: string | null;
  factors: Record<string, unknown>;
}

export interface AssignmentConfig {
  timezone: string;
  offerTtlMinutes: number;
  topicMatchWeight: number;
  intentMatchWeight: number;
  loadBalanceWeight: number;
  availabilityWeight: number;
  priorityWeights: Record<string, unknown>;
}

/**
 * Professional eligibility is NEVER just a UserRole. Verification, credentials,
 * capability scope, availability, suspension and capacity are all live checks.
 * Ranking factors are configurable product policy, not magic constants.
 */
@Injectable()
export class PharmacistEligibilityService {
  async assignmentConfig(manager: EntityManager): Promise<AssignmentConfig> {
    const policy = await manager.getRepository(ServicePolicy).findOne({
      where: {
        domain: PHARMACIST_DOMAIN,
        key: 'assignment',
        active: true,
      },
    });
    if (!policy) {
      throw new ServiceUnavailableException('ASSIGNMENT_POLICY_NOT_CONFIGURED');
    }
    const timezone = requiredString(policy.config, 'timezone');
    if (!DateTime.now().setZone(timezone).isValid) {
      throw new ServiceUnavailableException('ASSIGNMENT_TIMEZONE_INVALID');
    }
    return {
      timezone,
      offerTtlMinutes: requiredPositiveInt(policy.config, 'offer_ttl_minutes'),
      topicMatchWeight: requiredPositiveInt(
        policy.config,
        'topic_match_weight',
      ),
      intentMatchWeight: requiredPositiveInt(
        policy.config,
        'intent_match_weight',
      ),
      loadBalanceWeight: requiredPositiveInt(
        policy.config,
        'load_balance_weight',
      ),
      availabilityWeight: requiredPositiveInt(
        policy.config,
        'availability_weight',
      ),
      priorityWeights: requiredObject(policy.config, 'priority_weights'),
    };
  }

  async evaluate(
    manager: EntityManager,
    serviceCase: ServiceCase,
    profile: PharmacistServiceProfile,
    config: AssignmentConfig,
    now = new Date(),
  ): Promise<EligibilityResult> {
    const factors: Record<string, unknown> = {
      verification_status: profile.verification_status,
      active_cases: 0,
      topic_match: false,
      intent_match: false,
      availability_match: false,
      priority: serviceCase.priority,
    };
    const deny = (code: string): EligibilityResult => ({
      eligible: false,
      score: 0,
      disqualificationCode: code,
      factors,
    });
    if (profile.verification_status !== 'verified') return deny('NOT_VERIFIED');
    if (!profile.accepting_cases) return deny('NOT_ACCEPTING_CASES');

    // Background allocation and legacy callers must also use current account
    // state; they cannot rely on the HTTP JWT guard having run earlier.
    const account = await manager.getRepository(User).findOne({
      where: { user_id: profile.user_id },
    });
    if (account?.status !== 'active' || account.role !== UserRole.PHARMACIST) {
      return deny('ACTIVE_PHARMACIST_ACCOUNT_REQUIRED');
    }
    const canonical = await manager.getRepository(Pharmacist).findOne({
      where: { pharmacist_id: profile.pharmacist_id, user_id: profile.user_id },
    });
    if (!canonical) return deny('PHARMACIST_IDENTITY_NOT_FOUND');

    const credentials = await manager.getRepository(PharmacistCredential).find({
      where: {
        provider_profile_id: profile.provider_profile_id,
        verification_status: 'verified',
      },
    });
    if (!credentials.length) return deny('CREDENTIALS_NOT_VERIFIED');
    if (
      !serviceCase.service_type_id ||
      !(await currentProviderAuthorityWithin(
        manager,
        profile.user_id,
        serviceCase.service_type_id,
      ))
    )
      return deny('CURRENT_SERVICE_AUTHORIZATION_REQUIRED');

    const capabilities = await manager
      .getRepository(PharmacistCapability)
      .find({
        where: {
          provider_profile_id: profile.provider_profile_id,
          active: true,
        },
      });
    const freeForm =
      serviceCase.topic_id === null && serviceCase.intent_id === null;
    if (freeForm) {
      if (!profile.free_form_enabled) return deny('FREE_FORM_NOT_ENABLED');
    } else {
      const matching = capabilities.filter(
        (capability) =>
          (serviceCase.topic_id === null ||
            capability.topic_id === null ||
            capability.topic_id === serviceCase.topic_id) &&
          (serviceCase.intent_id === null ||
            capability.intent_id === null ||
            capability.intent_id === serviceCase.intent_id),
      );
      if (!matching.length) return deny('TOPIC_OR_INTENT_NOT_QUALIFIED');
      factors.topic_match = matching.some(
        (capability) => capability.topic_id === serviceCase.topic_id,
      );
      factors.intent_match = matching.some(
        (capability) => capability.intent_id === serviceCase.intent_id,
      );
    }

    const windows = await manager
      .getRepository(PharmacistAvailability)
      .find({ where: { provider_profile_id: profile.provider_profile_id } });
    const local = DateTime.fromJSDate(now).setZone(config.timezone);
    const weekday = local.weekday % 7; // Luxon: 1=Monday .. 7=Sunday
    const minute = local.hour * 60 + local.minute;
    const inWindow = windows.some(
      (window) =>
        window.weekday === weekday &&
        minute >= window.start_minute &&
        minute < window.end_minute,
    );
    if (!inWindow) return deny('OUTSIDE_AVAILABILITY');
    factors.availability_match = true;

    const activeCount = await manager
      .getRepository(ServiceCase)
      .createQueryBuilder('c')
      .where('c.assigned_provider_user_id = :providerId', {
        providerId: profile.user_id,
      })
      .andWhere('c.status IN (:...statuses)', { statuses: [...OPEN_STATUSES] })
      .getCount();
    factors.active_cases = activeCount;
    // Launch-readiness / K07: a hard concurrent-chat cap was never approved by
    // the owner. Capacity is MONITORED, never used as a silent disqualifier.
    // The profile value remains as an advisory threshold for the provider UI.
    factors.capacity_pressure =
      Number(factors.active_cases) >= profile.max_active_cases;
    factors.advisory_capacity = profile.max_active_cases;

    const priorityWeightRaw = config.priorityWeights[serviceCase.priority];
    const priorityWeight =
      typeof priorityWeightRaw === 'number' && priorityWeightRaw >= 0
        ? priorityWeightRaw
        : 0;
    const score =
      (factors.topic_match ? config.topicMatchWeight : 0) +
      (factors.intent_match ? config.intentMatchWeight : 0) +
      (factors.availability_match ? config.availabilityWeight : 0) +
      priorityWeight -
      Number(factors.active_cases) * config.loadBalanceWeight;
    factors.score_breakdown = {
      topic_match: factors.topic_match ? config.topicMatchWeight : 0,
      intent_match: factors.intent_match ? config.intentMatchWeight : 0,
      availability: config.availabilityWeight,
      priority: priorityWeight,
      load_penalty: Number(factors.active_cases) * config.loadBalanceWeight,
    };
    return {
      eligible: true,
      score,
      disqualificationCode: null,
      factors,
    };
  }
}
