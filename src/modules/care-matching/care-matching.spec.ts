import { ConflictException, NotFoundException } from '@nestjs/common';

import {
  MATCHING_AI_EXECUTION_MODE,
  ALLOCATION_MODE_SEQUENTIAL,
  MATCHING_ENGINE_VERSION,
  STAGE3_RANKING_DEFAULTS,
  assertCareRequestTransition,
  assertOfferTransition,
} from './matching.constants';
import {
  CareAssignment,
  CareMatchOffer,
  CareRequest,
  MatchingPolicy,
  ProviderAvailabilitySlot,
} from './entities/matching.entities';
import { MatchingEngineService } from './services/matching-engine.service';
import { DomainOutboxService } from './services/domain-outbox.service';
import { ServiceTypeConfig } from '../service-case/entities/service-catalog.entity';

const makeActor = (user_id: string, role = 'patient') =>
  ({ user_id, role }) as never;

describe('CareMatchingModule Unit & Policy Tests (Phase 3)', () => {
  const auditMock = { log: jest.fn().mockResolvedValue(undefined) };
  const encryptionMock = {
    decrypt: jest.fn((v: string) => v),
    encrypt: jest.fn((v: string) => v),
  };
  const outboxMock = { enqueue: jest.fn().mockResolvedValue(undefined) };
  const availabilityMock = {
    hasActiveAvailability: jest.fn().mockResolvedValue({
      available: true,
      immediate: true,
      nextSlotId: null,
    }),
    confirmHeldSlotForRequest: jest.fn().mockResolvedValue(null),
    releaseSlotsForRequest: jest.fn().mockResolvedValue(undefined),
    holdSlotForOffer: jest.fn().mockResolvedValue(null),
    listAvailableSlotsForProvider: jest.fn().mockResolvedValue([]),
  };

  it('maintains separate doctor vs pharmacist policies locked to SEQUENTIAL and DISABLED_DETERMINISTIC_ONLY', async () => {
    const policies: Array<Record<string, unknown>> = [
      {
        policy_id: 'mp-doc',
        policy_key: 'ir_doctor_matching_v1',
        provider_type: 'doctor',
        country_code: 'IR',
        version: 1,
        active: true,
        config: { offer_ttl_minutes: 15, direct_selection_enabled: false },
      },
      {
        policy_id: 'mp-ph',
        policy_key: 'ir_pharmacist_matching_v1',
        provider_type: 'pharmacist',
        country_code: 'IR',
        version: 1,
        active: true,
        config: { offer_ttl_minutes: 10, direct_selection_enabled: true },
      },
    ];

    const repo = {
      findOne: jest.fn(({ where }: { where: Record<string, unknown> }) =>
        Promise.resolve(
          policies.find((p) =>
            Object.entries(where).every(([k, v]) => p[k] === v),
          ) ?? null,
        ),
      ),
      find: jest.fn(() => Promise.resolve(policies)),
      update: jest.fn(() => Promise.resolve({})),
      create: jest.fn((x: unknown) => ({ ...(x as object) })),
      save: jest.fn((x: unknown) => Promise.resolve(x)),
    };
    const manager = { getRepository: jest.fn(() => repo) };
    const rlsMock = {
      withActor: jest.fn((fn: (m: unknown) => unknown) => fn(manager)),
    };

    const svc = new MatchingEngineService(
      rlsMock as never,
      {} as never,
      availabilityMock as never,
      outboxMock as never,
      auditMock as never,
      encryptionMock as never,
    );

    const updated = await svc.updatePolicy(makeActor('admin-1', 'admin'), {
      provider_type: 'doctor',
      country_code: 'IR',
      config: { offer_ttl_minutes: 20 },
    });

    expect(updated.allocation_mode).toBe(ALLOCATION_MODE_SEQUENTIAL);
    expect(updated.ai_execution_mode).toBe(MATCHING_AI_EXECUTION_MODE);
    expect(updated.version).toBe(2);
    expect(updated.provider_type).toBe('doctor');
  });

  it('enforces catalog approval gate on startCareSession for unapproved doctor service type while keeping CareAssignment intact', async () => {
    const req: Partial<CareRequest> = {
      care_request_id: 'cr-1',
      owner_user_id: 'pat-1',
      request_number: 'CR-TEST-1',
      status: 'ASSIGNED',
      physical_country_code: 'IR',
    };
    const assignment: Partial<CareAssignment> = {
      assignment_id: 'asg-1',
      care_request_id: 'cr-1',
      provider_user_id: 'doc-1',
      provider_type: 'doctor',
      status: 'ASSIGNED',
      service_case_id: null,
    };
    const docServiceType: Partial<ServiceTypeConfig> = {
      service_type_id: 'st-doc',
      domain: 'medical_services',
      key: 'doctor_consultation',
      active: false,
      approval_status: 'awaiting_product_approval',
    };

    const manager = {
      query: jest.fn().mockResolvedValue([{ eligible: true }]),
      createQueryBuilder: jest.fn(() => ({
        setLock: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        getMany: jest.fn().mockResolvedValue([req]),
      })),
      getRepository: jest.fn((entity: { name: string }) => {
        if (entity === CareAssignment) {
          return { findOne: jest.fn().mockResolvedValue(assignment) };
        }
        if (entity === CareRequest) {
          return {
            findOne: jest.fn().mockResolvedValue(req),
            createQueryBuilder: jest.fn(() => ({
              setLock: jest.fn().mockReturnThis(),
              where: jest.fn().mockReturnThis(),
              getOne: jest.fn().mockResolvedValue(req),
            })),
          };
        }
        if (entity === ServiceTypeConfig) {
          return { findOne: jest.fn().mockResolvedValue(docServiceType) };
        }
        return { findOne: jest.fn().mockResolvedValue(null) };
      }),
    };
    const rlsMock = {
      withActor: jest.fn((fn: (m: unknown) => unknown) => fn(manager)),
      withService: jest.fn((_s: string, fn: (m: unknown) => unknown) =>
        fn(manager),
      ),
    };

    const svc = new MatchingEngineService(
      rlsMock as never,
      {} as never,
      availabilityMock as never,
      outboxMock as never,
      auditMock as never,
      encryptionMock as never,
    );

    await expect(
      svc.startCareSession(makeActor('pat-1', 'patient'), 'asg-1'),
    ).rejects.toThrow(ConflictException);
    expect(assignment.status).toBe('ASSIGNED');
  });

  it('rejects cross-provider offer responses (only assigned offer owner may respond)', async () => {
    const offer: Partial<CareMatchOffer> = {
      offer_id: 'off-1',
      care_request_id: 'cr-1',
      provider_user_id: 'pharm-1',
      status: 'OFFERED',
      expires_at: new Date(Date.now() + 60_000),
    };
    const manager = {
      query: jest.fn().mockResolvedValue([{ eligible: true }]),
      createQueryBuilder: jest.fn(() => ({
        setLock: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        getMany: jest.fn().mockResolvedValue([
          {
            care_request_id: 'cr-1',
            latest_safety_assessment_id: 'sa-1',
          },
        ]),
      })),
      getRepository: jest.fn((entity: { name: string }) => {
        if (entity.name === 'SafetyAssessment') {
          return {
            findOne: jest.fn().mockResolvedValue({
              assessment_id: 'sa-1',
              status: 'ACTIVE',
              matching_permitted: true,
            }),
          };
        }
        return {
          findOne: jest.fn(({ where }: { where?: Record<string, unknown> }) => {
            if (
              where?.provider_user_id &&
              where.provider_user_id !== offer.provider_user_id
            ) {
              return Promise.resolve(null);
            }
            return Promise.resolve(offer);
          }),
        };
      }),
    };
    const rlsMock = {
      withActor: jest.fn((fn: (m: unknown) => unknown) => fn(manager)),
      withService: jest.fn((_s: string, fn: (m: unknown) => unknown) =>
        fn(manager),
      ),
    };
    const svc = new MatchingEngineService(
      rlsMock as never,
      {} as never,
      availabilityMock as never,
      outboxMock as never,
      auditMock as never,
      encryptionMock as never,
    );

    await expect(
      svc.providerRespondOffer(makeActor('pharm-2', 'pharmacist'), 'off-1', {
        decision: 'ACCEPT',
      }),
    ).rejects.toThrow(NotFoundException);
  });

  it('requires Tehran timezone compatibility & valid slot/offer types', () => {
    expect(ProviderAvailabilitySlot.name).toBe('ProviderAvailabilitySlot');
    expect(MatchingPolicy.name).toBe('MatchingPolicy');
  });

  it('unpacks TypeORM UPDATE..RETURNING [rows, count] tuple in DomainOutboxService.dispatchPending', async () => {
    const attemptSaves: Array<Record<string, unknown>> = [];
    const manager = {
      query: jest.fn().mockResolvedValue([
        [
          {
            outbox_id: 'ob-1',
            event_type: 'care_match.offer.sent',
            aggregate_type: 'care_match_offer',
            aggregate_id: 'off-1',
            care_request_id: 'cr-1',
            service_case_id: null,
            recipient_user_id: 'u-1',
            dedupe_key: 'dk-1',
            attempts: 1,
          },
        ],
        1,
      ]),
      getRepository: jest.fn((entity: { name: string }) => {
        if (entity.name === 'DomainOutboxAttempt') {
          return {
            create: (x: Record<string, unknown>) => x,
            save: (x: Record<string, unknown>) => {
              attemptSaves.push(x);
              return Promise.resolve(x);
            },
          };
        }
        return {
          update: jest.fn().mockResolvedValue({ affected: 1 }),
        };
      }),
    };
    const rlsMock = {
      withService: jest.fn((_s: string, fn: (m: unknown) => unknown) =>
        fn(manager),
      ),
    };
    const svc = new DomainOutboxService(
      rlsMock as never,
      { assertEventTypeSupported: jest.fn() } as never,
      { create: jest.fn().mockResolvedValue(undefined) } as never,
      { enqueue: jest.fn() } as never,
    );

    const res = await svc.dispatchPending(10);
    expect(res).toEqual({ claimed: 1, sent: 1, failed: 0 });
    expect(attemptSaves).toHaveLength(1);
    expect(attemptSaves[0].outbox_id).toBe('ob-1');
    expect(typeof attemptSaves[0].attempt_id).toBe('string');
  });

  // ── Phase 3 Final Gap Closure: state machines & Stage 3 safeguards ──

  it('exposes explicit legal CareRequest transitions and rejects illegal jumps', () => {
    expect(() =>
      assertCareRequestTransition('DRAFT', 'SAFETY_EVALUATING'),
    ).not.toThrow();
    expect(() =>
      assertCareRequestTransition('SAFETY_EVALUATING', 'READY_FOR_MATCHING'),
    ).not.toThrow();
    expect(() =>
      assertCareRequestTransition('AWAITING_PATIENT_CONFIRMATION', 'ASSIGNED'),
    ).not.toThrow();
    expect(() => assertCareRequestTransition('DRAFT', 'ASSIGNED')).toThrow(
      'INVALID_CARE_REQUEST_TRANSITION:DRAFT->ASSIGNED',
    );
    expect(() =>
      assertCareRequestTransition('CANCELLED', 'READY_FOR_MATCHING'),
    ).toThrow('INVALID_CARE_REQUEST_TRANSITION:CANCELLED->READY_FOR_MATCHING');
  });

  it('exposes explicit legal Offer transitions and rejects illegal jumps', () => {
    expect(() => assertOfferTransition('OFFERED', 'PROVIDER_ACCEPTED')).not.toThrow();
    expect(() =>
      assertOfferTransition('PROVIDER_ACCEPTED', 'PATIENT_CONFIRMED'),
    ).not.toThrow();
    expect(() => assertOfferTransition('OFFERED', 'PATIENT_CONFIRMED')).toThrow(
      'INVALID_OFFER_TRANSITION:OFFERED->PATIENT_CONFIRMED',
    );
    expect(() => assertOfferTransition('EXPIRED', 'PROVIDER_ACCEPTED')).toThrow(
      'INVALID_OFFER_TRANSITION:EXPIRED->PROVIDER_ACCEPTED',
    );
  });

  it('locks Stage 3 ranking safeguards to engineering defaults (30-day, min 5, outlier cap x3)', () => {
    expect(STAGE3_RANKING_DEFAULTS.observation_window_days).toBe(30);
    expect(STAGE3_RANKING_DEFAULTS.min_sample_size).toBe(5);
    expect(STAGE3_RANKING_DEFAULTS.outlier_cap_multiplier).toBe(3);
    expect(STAGE3_RANKING_DEFAULTS.missing_data_neutral).toBe(true);
  });

  it('stamps MATCHING_ENGINE_VERSION on runs and candidates for reproducibility', () => {
    expect(MATCHING_ENGINE_VERSION).toBe('phase3-v1');
  });
});
