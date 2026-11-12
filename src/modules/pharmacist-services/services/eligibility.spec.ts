import { DateTime } from 'luxon';
import { ServiceUnavailableException } from '@nestjs/common';

import { ServiceCase } from '../../service-case/entities/service-case.entity';
import type { PharmacistServiceProfile } from '../entities/pharmacist.entity';
import { createInMemoryHarness } from '../../service-case/testing/in-memory-data-source';
import { PharmacistEligibilityService } from './eligibility.service';

const service = new PharmacistEligibilityService();
const NOW = new Date('2026-11-06T10:00:00Z');

function caseRow(overrides: Partial<ServiceCase> = {}): ServiceCase {
  return {
    case_id: 'case-1',
    service_type_id: 'service-1',
    topic_id: 'topic-1',
    intent_id: 'intent-1',
    priority: 'standard',
    status: 'awaiting_assignment',
    ...overrides,
  } as unknown as ServiceCase;
}

type FixtureRow = Record<string, unknown> & { [key: string]: unknown };
function asProfile(row: FixtureRow): PharmacistServiceProfile {
  return row as unknown as PharmacistServiceProfile;
}

function profile(overrides: Record<string, unknown> = {}) {
  return {
    provider_profile_id: 'profile-1',
    user_id: 'ph1',
    pharmacist_id: 'canonical-1',
    verification_status: 'verified',
    accepting_cases: true,
    free_form_enabled: true,
    max_active_cases: 5,
    specialties: [],
    last_assigned_at: null,
    ...overrides,
  };
}

function eligibleHarness(profileOverrides: Record<string, unknown> = {}) {
  const harness = createInMemoryHarness();
  // Unit SQL boundary double, not PostgreSQL/authorization acceptance evidence.
  harness.queryImpl.current = (sql) =>
    Promise.resolve(
      sql.includes('provider_is_eligible') ? [{ allowed: true }] : [],
    );
  const weekday = DateTime.fromJSDate(NOW).setZone('Asia/Tehran').weekday % 7;
  harness.add('ServicePolicy', {
    domain: 'pharmacist_services',
    key: 'assignment',
    version: 1,
    active: true,
    config: {
      timezone: 'Asia/Tehran',
      offer_ttl_minutes: 30,
      topic_match_weight: 5,
      intent_match_weight: 3,
      load_balance_weight: 2,
      availability_weight: 1,
      priority_weights: { standard: 1, priority: 3, guaranteed: 5 },
    },
  });
  harness.add('User', { user_id: 'ph1', status: 'active', role: 'pharmacist' });
  harness.add('Pharmacist', { pharmacist_id: 'canonical-1', user_id: 'ph1' });
  harness.add('PharmacistServiceProfile', profile(profileOverrides));
  harness.add('PharmacistCredential', {
    provider_profile_id: 'profile-1',
    verification_status: 'verified',
  });
  harness.add('PharmacistCapability', {
    provider_profile_id: 'profile-1',
    topic_id: 'topic-1',
    intent_id: 'intent-1',
    active: true,
  });
  harness.add('PharmacistAvailability', {
    provider_profile_id: 'profile-1',
    weekday,
    start_minute: 0,
    end_minute: 1440,
  });
  return harness;
}

describe('PharmacistEligibilityService — professional scope is not a role', () => {
  it('fails closed when the assignment policy is absent', async () => {
    const harness = createInMemoryHarness();
    // Unit SQL boundary double, not PostgreSQL/authorization acceptance evidence.
    harness.queryImpl.current = (sql) =>
      Promise.resolve(
        sql.includes('provider_is_eligible') ? [{ allowed: true }] : [],
      );
    await expect(
      service.assignmentConfig(harness.manager),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('denies stale or revoked canonical service authority despite verified legacy credentials', async () => {
    const harness = eligibleHarness();
    harness.queryImpl.current = (sql) =>
      Promise.resolve(
        sql.includes('provider_is_eligible') ? [{ allowed: false }] : [],
      );
    const result = await service.evaluate(
      harness.manager,
      caseRow(),
      asProfile(harness.repository('PharmacistServiceProfile')[0]),
      await service.assignmentConfig(harness.manager),
      NOW,
    );
    expect(result.disqualificationCode).toBe(
      'CURRENT_SERVICE_AUTHORIZATION_REQUIRED',
    );
  });
  it('never substitutes general provider approval when the service identity is missing', async () => {
    const harness = eligibleHarness();
    const result = await service.evaluate(
      harness.manager,
      caseRow({ service_type_id: undefined }),
      asProfile(harness.repository('PharmacistServiceProfile')[0]),
      await service.assignmentConfig(harness.manager),
      NOW,
    );
    expect(result.disqualificationCode).toBe(
      'CURRENT_SERVICE_AUTHORIZATION_REQUIRED',
    );
  });
  it('rejects an unverified, suspended or non-accepting provider', async () => {
    for (const status of ['pending', 'rejected', 'suspended']) {
      const harness = eligibleHarness({ verification_status: status });
      const config = await service.assignmentConfig(harness.manager);
      const result = await service.evaluate(
        harness.manager,
        caseRow(),
        asProfile(harness.repository('PharmacistServiceProfile')[0]),
        config,
        NOW,
      );
      expect(result.eligible).toBe(false);
      expect(result.disqualificationCode).toBe('NOT_VERIFIED');
    }
    const notAccepting = eligibleHarness({ accepting_cases: false });
    const config = await service.assignmentConfig(notAccepting.manager);
    const result = await service.evaluate(
      notAccepting.manager,
      caseRow(),
      asProfile(notAccepting.repository('PharmacistServiceProfile')[0]),
      config,
      NOW,
    );
    expect(result.disqualificationCode).toBe('NOT_ACCEPTING_CASES');
  });

  it('requires at least one verified credential', async () => {
    const harness = eligibleHarness();
    harness.repository('PharmacistCredential')[0].verification_status =
      'pending';
    const config = await service.assignmentConfig(harness.manager);
    const result = await service.evaluate(
      harness.manager,
      caseRow(),
      asProfile(harness.repository('PharmacistServiceProfile')[0]),
      config,
      NOW,
    );
    expect(result.disqualificationCode).toBe('CREDENTIALS_NOT_VERIFIED');
  });

  it('requires a live Topic/Intent capability', async () => {
    const harness = eligibleHarness();
    harness.repository('PharmacistCapability')[0].topic_id = 'other-topic';
    harness.repository('PharmacistCapability')[0].intent_id = 'other-intent';
    const config = await service.assignmentConfig(harness.manager);
    const result = await service.evaluate(
      harness.manager,
      caseRow(),
      asProfile(harness.repository('PharmacistServiceProfile')[0]),
      config,
      NOW,
    );
    expect(result.disqualificationCode).toBe('TOPIC_OR_INTENT_NOT_QUALIFIED');
  });

  it('requires an explicit free-form capability for free questions', async () => {
    const harness = eligibleHarness({ free_form_enabled: false });
    const config = await service.assignmentConfig(harness.manager);
    const result = await service.evaluate(
      harness.manager,
      caseRow({ topic_id: null, intent_id: null }),
      asProfile(harness.repository('PharmacistServiceProfile')[0]),
      config,
      NOW,
    );
    expect(result.disqualificationCode).toBe('FREE_FORM_NOT_ENABLED');
  });

  it('enforces availability windows in the configured timezone', async () => {
    const harness = eligibleHarness();
    harness.repository('PharmacistAvailability')[0].end_minute = 1;
    const config = await service.assignmentConfig(harness.manager);
    const result = await service.evaluate(
      harness.manager,
      caseRow(),
      asProfile(harness.repository('PharmacistServiceProfile')[0]),
      config,
      NOW,
    );
    expect(result.disqualificationCode).toBe('OUTSIDE_AVAILABILITY');
  });

  it('monitors capacity pressure without an unapproved hard cap', async () => {
    const harness = eligibleHarness({ max_active_cases: 1 });
    harness.add('ServiceCase', {
      case_id: 'active-1',
      assigned_provider_user_id: 'ph1',
      status: 'in_consultation',
    });
    const config = await service.assignmentConfig(harness.manager);
    const result = await service.evaluate(
      harness.manager,
      caseRow(),
      asProfile(harness.repository('PharmacistServiceProfile')[0]),
      config,
      NOW,
    );
    expect(result.eligible).toBe(true);
    expect(result.disqualificationCode).toBeNull();
    expect(result.factors.capacity_pressure).toBe(true);
  });

  it('produces an explainable, configurable ranking score for a qualified provider', async () => {
    const harness = eligibleHarness();
    const config = await service.assignmentConfig(harness.manager);
    const result = await service.evaluate(
      harness.manager,
      caseRow(),
      asProfile(harness.repository('PharmacistServiceProfile')[0]),
      config,
      NOW,
    );
    expect(result.eligible).toBe(true);
    expect(result.score).toBe(10); // 5 topic + 3 intent + 1 availability + 1 priority - 0 load
    expect(result.factors.score_breakdown).toEqual({
      topic_match: 5,
      intent_match: 3,
      availability: 1,
      priority: 1,
      load_penalty: 0,
    });
  });

  it('rejects a configured timezone Luxon cannot resolve', async () => {
    const harness = eligibleHarness();
    harness.repository('ServicePolicy')[0].config = {
      ...(harness.repository('ServicePolicy')[0].config as Record<
        string,
        unknown
      >),
      timezone: 'Not/A_Zone',
    };
    await expect(service.assignmentConfig(harness.manager)).rejects.toThrow(
      'ASSIGNMENT_TIMEZONE_INVALID',
    );
  });
  it.each(['suspended', 'inactive'])(
    'denies %s accounts independently from the verified profile',
    async (status) => {
      const harness = eligibleHarness();
      harness.repository('User')[0].status = status;
      const result = await service.evaluate(
        harness.manager,
        caseRow(),
        asProfile(harness.repository('PharmacistServiceProfile')[0]),
        await service.assignmentConfig(harness.manager),
        NOW,
      );
      expect(result.disqualificationCode).toBe(
        'ACTIVE_PHARMACIST_ACCOUNT_REQUIRED',
      );
    },
  );
  it('denies a wrong live account role', async () => {
    const harness = eligibleHarness();
    harness.repository('User')[0].role = 'patient';
    const result = await service.evaluate(
      harness.manager,
      caseRow(),
      asProfile(harness.repository('PharmacistServiceProfile')[0]),
      await service.assignmentConfig(harness.manager),
      NOW,
    );
    expect(result.eligible).toBe(false);
    expect(result.disqualificationCode).toBe(
      'ACTIVE_PHARMACIST_ACCOUNT_REQUIRED',
    );
  });
  it('denies a canonical identity belonging to another user', async () => {
    const harness = eligibleHarness();
    harness.repository('Pharmacist')[0].user_id = 'other-user';
    const result = await service.evaluate(
      harness.manager,
      caseRow(),
      asProfile(harness.repository('PharmacistServiceProfile')[0]),
      await service.assignmentConfig(harness.manager),
      NOW,
    );
    expect(result.disqualificationCode).toBe('PHARMACIST_IDENTITY_NOT_FOUND');
  });
});
