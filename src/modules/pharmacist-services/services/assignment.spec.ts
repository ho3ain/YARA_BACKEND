import { ConflictException } from '@nestjs/common';
import type { ConsultationLifecycleService } from '../../consultation-lifecycle/services/lifecycle.service';
import { DateTime } from 'luxon';

import { AuditService } from '../../audit/services/audit.service';
import { RlsContextService } from '../../security/services/rls-context.service';
import { UserRole } from '../../auth/enums/user-role.enum';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { ServiceCase } from '../../service-case/entities/service-case.entity';
import { CaseWorkflowService } from '../../service-case/services/workflow.service';
import { CaseOutboxService } from '../../service-case/services/outbox.service';
import { OperationalMetricsService } from '../../service-case/services/operational-metrics.service';
import { CasePaymentService } from '../../service-case/services/payment.service';
import { EncryptionService } from '../../security/services/encryption.service';
import { FileSignatureService } from '../../service-case/services/file-signature.service';
import {
  createInMemoryHarness,
  type InMemoryHarness,
} from '../../service-case/testing/in-memory-data-source';
import { PharmacistEligibilityService } from './eligibility.service';
import { PharmacistAssignmentService } from './assignment.service';
import { PharmacistAdminService } from './pharmacist-admin.service';

const NOW = new Date('2026-11-06T10:00:00Z');
const provider1: AuthenticatedUser = {
  sub: 'ph1',
  user_id: 'ph1',
  role: UserRole.PHARMACIST,
};
const provider2: AuthenticatedUser = {
  sub: 'ph2',
  user_id: 'ph2',
  role: UserRole.PHARMACIST,
};
const admin: AuthenticatedUser = {
  sub: 'a1',
  user_id: 'a1',
  role: UserRole.ADMIN,
};

function baseHarness(
  options: {
    eligible?: boolean;
    providerCount?: number;
    activeForFirst?: number;
  } = {},
) {
  const harness = createInMemoryHarness();
  // Unit SQL boundary double, not PostgreSQL/authorization acceptance evidence.
  harness.queryImpl.current = (sql) =>
    Promise.resolve(
      sql.includes('provider_is_eligible') ? [{ allowed: true }] : [],
    );
  const weekday = DateTime.fromJSDate(NOW).setZone('Asia/Tehran').weekday % 7;
  harness.add('ServiceCase', {
    case_id: 'case-1',
    service_type_id: 'service-1',
    case_number: 'PSC-ASSIGN-1',
    owner_user_id: 'p1',
    patient_user_id: 'p1',
    status: 'awaiting_assignment',
    priority: 'standard',
    topic_id: null,
    intent_id: null,
    version: 0,
    assigned_provider_user_id: null,
    conversation_id: null,
    price_snapshot: null,
    payment_id: null,
    sla_policy_id: null,
  });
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
      priority_weights: { standard: 1 },
    },
  });
  const count = options.providerCount ?? 1;
  for (let i = 1; i <= count; i += 1) {
    const userId = `ph${i}`;
    harness.add('User', {
      user_id: userId,
      status: 'active',
      role: 'pharmacist',
    });
    harness.add('Pharmacist', {
      pharmacist_id: `canonical-${i}`,
      user_id: userId,
    });
    harness.add('PharmacistServiceProfile', {
      provider_profile_id: `profile-${i}`,
      user_id: userId,
      pharmacist_id: `canonical-${i}`,
      verification_status: options.eligible === false ? 'pending' : 'verified',
      accepting_cases: true,
      free_form_enabled: true,
      max_active_cases: 5,
      specialties: [],
      last_assigned_at: i === 1 ? new Date('2026-11-05T10:00:00Z') : null,
    });
    harness.add('PharmacistCredential', {
      provider_profile_id: `profile-${i}`,
      verification_status: 'verified',
    });
    harness.add('PharmacistCapability', {
      provider_profile_id: `profile-${i}`,
      topic_id: null,
      intent_id: null,
      active: true,
    });
    harness.add('PharmacistAvailability', {
      provider_profile_id: `profile-${i}`,
      weekday,
      start_minute: 0,
      end_minute: 1440,
    });
  }
  for (let i = 0; i < (options.activeForFirst ?? 0); i += 1) {
    harness.add('ServiceCase', {
      case_id: `active-${i}`,
      assigned_provider_user_id: 'ph1',
      status: 'in_consultation',
    });
  }
  return harness;
}

function serviceFor(harness: InMemoryHarness) {
  const auditLog = jest.fn().mockResolvedValue(undefined);
  const outboxEnqueue = jest.fn().mockResolvedValue(undefined);
  const audit = { log: auditLog } as unknown as AuditService;
  const outbox = { enqueue: outboxEnqueue } as unknown as CaseOutboxService;
  const rls = {
    withService: (
      service: string,
      work: (manager: unknown) => Promise<unknown>,
    ) => {
      void service;
      return work(harness.manager);
    },
    withAdmin: (
      actor: unknown,
      work: (manager: unknown) => Promise<unknown>,
    ) => {
      void actor;
      return work(harness.manager);
    },
  } as unknown as RlsContextService;
  const workflowTransition = jest.fn(
    async (input: { to: string; manager: InMemoryHarness['manager'] }) => {
      const repo = input.manager.getRepository(ServiceCase);
      const row = await repo.findOne({ where: { case_id: 'case-1' } });
      await repo.update(
        { case_id: 'case-1' },
        {
          status: input.to as ServiceCase['status'],
          assigned_provider_user_id: 'ph1',
          version: Number(row?.version ?? 0) + 1,
        },
      );
      return { ...(row ?? {}), status: input.to } as ServiceCase;
    },
  );
  const workflow = {
    transition: workflowTransition,
  } as unknown as CaseWorkflowService;
  const eligibility = new PharmacistEligibilityService();
  const metrics = new OperationalMetricsService(rls);
  const lifecycle = {
    consumeOnAcceptanceWithinTransaction: jest
      .fn()
      .mockResolvedValue({ skipped: true }),
  } as unknown as ConsultationLifecycleService;
  const assignment = new PharmacistAssignmentService(
    harness.dataSource,
    eligibility,
    workflow,
    outbox,
    audit,
    rls,
    metrics,
    lifecycle,
  );
  return {
    audit,
    outbox,
    rls,
    workflow,
    eligibility,
    assignment,
    auditLog,
    outboxEnqueue,
    workflowTransition,
  };
}

describe('PharmacistAssignmentService — explainable, race-safe assignment', () => {
  it('ranks eligible providers by policy and records every attempt', async () => {
    const harness = baseHarness({ providerCount: 2, activeForFirst: 2 });
    const { assignment, auditLog } = serviceFor(harness);
    const offer = await assignment.assignNext('case-1', NOW);
    expect(offer?.provider_user_id).toBe('ph2'); // lower active load wins
    expect(offer?.selection_reason).toBeDefined();
    expect(harness.repository('AssignmentAttempt')).toHaveLength(2);
    expect(harness.repository('ServiceCase')[0].status).toBe(
      'awaiting_assignment',
    );
    expect(auditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'pharmacist.assigned' }),
    );
  });

  it('keeps the case in the queue when no provider is eligible', async () => {
    const harness = baseHarness({ eligible: false });
    const { assignment, outboxEnqueue } = serviceFor(harness);
    expect(await assignment.assignNext('case-1', NOW)).toBeNull();
    expect(harness.repository('ServiceCase')[0].status).toBe(
      'awaiting_assignment',
    );
    expect(
      harness
        .repository('AssignmentAttempt')
        .some((row) => row.disqualification_code === 'NO_ELIGIBLE_PROVIDER'),
    ).toBe(true);
    expect(outboxEnqueue).toHaveBeenCalledWith(
      harness.manager,
      expect.objectContaining({ eventType: 'assignment.queue_waiting' }),
    );
  });

  it('allows only ONE of two concurrent accepts to win', async () => {
    const harness = baseHarness();
    const { assignment, workflowTransition } = serviceFor(harness);
    await assignment.assignNext('case-1', NOW);
    const results = await Promise.allSettled([
      assignment.accept('case-1', provider1, undefined, NOW),
      assignment.accept('case-1', provider1, undefined, NOW),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1);
    expect(workflowTransition).toHaveBeenCalledTimes(1);
    expect(harness.repository('ServiceCase')[0].status).toBe('accepted');
  });

  it('rejects with a reason, records the attempt and reassigns to a different provider', async () => {
    const harness = baseHarness({ providerCount: 2 });
    const { assignment, auditLog } = serviceFor(harness);
    const first = await assignment.assignNext('case-1', NOW);
    const firstActor =
      first?.provider_user_id === 'ph1' ? provider1 : provider2;
    await expect(
      assignment.reject('case-1', firstActor, ' ', undefined, NOW),
    ).rejects.toBeInstanceOf(ConflictException);
    await assignment.reject(
      'case-1',
      firstActor,
      'outside my scope',
      undefined,
      NOW,
    );
    const offers = harness.repository('AssignmentOffer');
    expect(offers.find((row) => row.offer_id === first?.offer_id)?.status).toBe(
      'rejected',
    );
    const active = offers.find((row) => row.status === 'offered');
    expect(active?.provider_user_id).not.toBe(first?.provider_user_id);
    expect(harness.repository('ServiceCase')[0].status).toBe(
      'awaiting_assignment',
    );
    expect(auditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'assignment.rejected' }),
    );
  });

  it('expires stale offers and re-offers without losing the case', async () => {
    const harness = baseHarness();
    const { assignment } = serviceFor(harness);
    const offer = await assignment.assignNext('case-1', NOW);
    harness.repository('AssignmentOffer')[0].expires_at = new Date(
      '2026-11-06T09:00:00Z',
    );
    void offer;
    const expired = await assignment.expireOffers(NOW);
    expect(expired).toBe(1);
    expect(
      harness
        .repository('AssignmentOffer')
        .some((row) => row.status === 'offered'),
    ).toBe(true);
    expect(harness.repository('ServiceCase')[0].status).toBe(
      'awaiting_assignment',
    );
  });
});

describe('PharmacistAdminService manual assignment', () => {
  // manualAssign() evaluates live eligibility against the wall clock, while
  // baseHarness() derives the availability weekday from the fixed NOW. Pin the
  // clock so this test stays deterministic on any calendar day/weekday.
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(NOW);
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('still enforces live eligibility and audits the administrative override', async () => {
    const harness = baseHarness({ eligible: false });
    const { audit, auditLog, rls, eligibility, workflow } = serviceFor(harness);
    const adminService = new PharmacistAdminService(
      harness.dataSource,
      rls,
      audit,
      {} as EncryptionService,
      {} as FileSignatureService,
      {} as CasePaymentService,
      workflow,
      eligibility,
    );
    await expect(
      adminService.manualAssign(admin, 'case-1', {
        providerUserId: 'ph1',
        reason: 'urgent override',
      }),
    ).rejects.toThrow('NOT_VERIFIED');
    harness.repository('PharmacistServiceProfile')[0].verification_status =
      'verified';
    const offer = await adminService.manualAssign(admin, 'case-1', {
      providerUserId: 'ph1',
      reason: 'urgent override',
    });
    expect(offer.manual).toBe(true);
    expect(auditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'administrative_override' }),
    );
  });
});
