import { ConflictException, ForbiddenException } from '@nestjs/common';

import { AuditService } from '../../audit/services/audit.service';
import { RlsContextService } from '../../security/services/rls-context.service';
import { UserRole } from '../../auth/enums/user-role.enum';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { CASE_TRANSITIONS, findTransition, isTerminal } from '../constants';
import { CaseWorkflowService } from './workflow.service';
import { CaseOutboxService } from './outbox.service';
import { OperationalMetricsService } from './operational-metrics.service';
import { createInMemoryHarness } from '../testing/in-memory-data-source';

const patient: AuthenticatedUser = {
  sub: 'patient-1',
  user_id: 'patient-1',
  role: UserRole.PATIENT,
};

describe('Service Case state machine (Sprint 1)', () => {
  it('publishes a complete, acyclic transition matrix with actor + precondition + audit + notification', () => {
    expect(CASE_TRANSITIONS.length).toBeGreaterThan(20);
    for (const rule of CASE_TRANSITIONS) {
      expect(rule.actors.length).toBeGreaterThan(0);
      expect(rule.auditEvent).toMatch(/^[a-z_.]+$/);
      expect(rule.from).not.toBe(rule.to);
    }
    expect(
      findTransition('draft', 'awaiting_payment', 'patient')?.precondition,
    ).toBe('pricing_configured');
    expect(
      findTransition('awaiting_payment', 'submitted', 'patient'),
    ).toBeNull();
    expect(isTerminal('completed')).toBe(true);
    expect(isTerminal('refunded')).toBe(true);
    expect(isTerminal('answered')).toBe(false);
  });

  it('never lets a patient answer, or a pharmacist answer before acceptance', () => {
    expect(findTransition('accepted', 'answered', 'patient')).toBeNull();
    expect(
      findTransition('awaiting_assignment', 'answered', 'provider'),
    ).toBeNull();
    expect(
      findTransition('awaiting_payment', 'awaiting_assignment', 'system'),
    ).toBeNull();
  });

  const buildService = (status: string, version = 0) => {
    const harness = createInMemoryHarness();
    harness.add('ServiceCase', {
      case_id: 'case-1',
      case_number: 'PSC-TEST-1',
      owner_user_id: patient.user_id,
      patient_user_id: patient.user_id,
      status,
      version,
      assigned_provider_user_id: null,
      conversation_id: null,
      price_snapshot: null,
      payment_id: null,
      created_at: new Date(),
      updated_at: new Date(),
    });
    const auditLog = jest.fn().mockResolvedValue(undefined);
    const outboxEnqueue = jest.fn().mockResolvedValue(undefined);
    const applyActor = jest.fn().mockResolvedValue(undefined);
    const audit = { log: auditLog } as unknown as AuditService;
    const outbox = { enqueue: outboxEnqueue } as unknown as CaseOutboxService;
    const rls = {
      applyActor,
      withService: (
        _service: string,
        work: (manager: unknown) => Promise<unknown>,
      ) => work(harness.manager),
    } as unknown as RlsContextService;
    const metrics = new OperationalMetricsService(rls);
    const service = new CaseWorkflowService(
      harness.dataSource,
      audit,
      rls,
      outbox,
      metrics,
    );
    return {
      harness,
      audit,
      outbox,
      rls,
      service,
      auditLog,
      outboxEnqueue,
      applyActor,
    };
  };

  it('rejects an invalid transition and a missing business precondition', async () => {
    const { service, auditLog, outboxEnqueue } = buildService('draft');
    await expect(
      service.transition({
        caseId: 'case-1',
        to: 'answered',
        actor: patient,
        actorKind: 'patient',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      service.transition({
        caseId: 'case-1',
        to: 'awaiting_payment',
        actor: patient,
        actorKind: 'patient',
      }),
    ).rejects.toThrow('pricing_configured');
    expect(auditLog).not.toHaveBeenCalled();
    expect(outboxEnqueue).not.toHaveBeenCalled();
  });

  it('writes status, transition history, timeline, audit and outbox in ONE manager transaction', async () => {
    const { service, harness, auditLog, outboxEnqueue, applyActor } =
      buildService('draft');
    const row = await service.transition({
      caseId: 'case-1',
      to: 'awaiting_payment',
      actor: patient,
      actorKind: 'patient',
      proof: { pricingConfigured: true },
      correlationId: 'req-1',
    });
    expect(row.status).toBe('awaiting_payment');
    expect(row.version).toBe(1);
    expect(harness.repository('WorkflowTransition')).toHaveLength(1);
    expect(harness.repository('CaseTimelineEntry')[0].event_type).toBe(
      'case.submitted',
    );
    expect(applyActor).toHaveBeenCalledWith(harness.manager, patient.user_id);
    const auditCalls = auditLog.mock.calls as unknown as Array<
      [Record<string, unknown>]
    >;
    expect(auditCalls[0][0].entityManager).toBe(harness.manager);
    expect(auditCalls[0][0].correlationId).toBe('req-1');
    expect(outboxEnqueue).toHaveBeenCalledWith(
      harness.manager,
      expect.objectContaining({ eventType: 'case.submitted' }),
    );
  });

  const systemActor: AuthenticatedUser = {
    sub: '00000000-0000-0000-0000-000000000001',
    user_id: '00000000-0000-0000-0000-000000000001',
    role: UserRole.SUPER_ADMIN,
  };

  it('BOOT-SWEEP-001/002: a system-driven cancel writes no synthetic actor id', async () => {
    const { service, harness } = buildService('awaiting_assignment');
    const row = await service.transition({
      caseId: 'case-1',
      to: 'cancelled',
      actor: systemActor,
      actorKind: 'system',
      serviceContext: true,
      reason: 'case.acceptance_expired',
    });
    expect(row.status).toBe('cancelled');
    // A synthetic SYSTEM_ACTOR is not an auth.users row; persisting it in any
    // FK-constrained actor column 500s the lifecycle sweep.
    expect(row.cancelled_by).toBeNull();
    const transitions = harness.repository('WorkflowTransition');
    expect(transitions).toHaveLength(1);
    expect(transitions[0].actor_user_id).toBeNull();
    expect(transitions[0].actor_kind).toBe('system');
    expect(harness.repository('CaseTimelineEntry')[0].actor_user_id).toBeNull();
  });

  it('a patient-driven cancel still records the real verified actor id', async () => {
    const { service, harness } = buildService('awaiting_assignment');
    const row = await service.transition({
      caseId: 'case-1',
      to: 'cancelled',
      actor: patient,
      actorKind: 'patient',
    });
    expect(row.status).toBe('cancelled');
    expect(row.cancelled_by).toBe(patient.user_id);
    expect(harness.repository('WorkflowTransition')[0].actor_user_id).toBe(
      patient.user_id,
    );
  });

  it('is idempotent on a replay of an already-applied transition', async () => {
    const { service, auditLog, outboxEnqueue } =
      buildService('awaiting_payment');
    const result = await service.transition({
      caseId: 'case-1',
      to: 'awaiting_payment',
      actor: patient,
      actorKind: 'patient',
      proof: { pricingConfigured: true },
    });
    expect(result.status).toBe('awaiting_payment');
    expect(auditLog).not.toHaveBeenCalled();
    expect(outboxEnqueue).not.toHaveBeenCalled();
  });

  it('rejects a stale concurrent writer through the version-guarded update', async () => {
    const { service } = buildService('draft');
    const input = {
      caseId: 'case-1',
      to: 'awaiting_payment' as const,
      actor: patient,
      actorKind: 'patient' as const,
      proof: { pricingConfigured: true },
    };
    const results = await Promise.allSettled([
      service.transition(input),
      service.transition(input),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1);
    const rejected = results.find((r) => r.status === 'rejected');
    expect(
      rejected && rejected.status === 'rejected' ? rejected.reason : null,
    ).toBeInstanceOf(ConflictException);
  });

  it('does not reopen a completed case with an ordinary request', async () => {
    const { service } = buildService('completed');
    await expect(
      service.transition({
        caseId: 'case-1',
        to: 'in_consultation',
        actor: patient,
        actorKind: 'patient',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});
