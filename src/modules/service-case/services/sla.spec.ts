import { RlsContextService } from '../../security/services/rls-context.service';
import { SlaPolicy } from '../entities/service-catalog.entity';
import { CaseOutboxService } from './outbox.service';
import { OperationalMetricsService } from './operational-metrics.service';
import {
  CaseSlaService,
  deadlinesOnAccept,
  deadlinesOnFollowUp,
  deadlinesOnSubmit,
  resumeFinalAnswerDeadline,
} from './sla.service';
import { createInMemoryHarness } from '../testing/in-memory-data-source';

const policy = {
  acceptance_due_minutes: 30,
  first_response_due_minutes: 60,
  final_answer_due_minutes: 180,
  patient_reply_due_minutes: 45,
  warning_minutes: 10,
} as SlaPolicy;

describe('SLA arithmetic (policy-driven, no hardcoded product times)', () => {
  const now = new Date('2026-11-06T10:00:00Z');
  const minutes = (date: Date | null) =>
    date ? (date.getTime() - now.getTime()) / 60_000 : null;

  it('computes acceptance, first-response, final-answer and warning clocks', () => {
    const submitted = deadlinesOnSubmit(policy, now);
    expect(minutes(submitted.acceptance_due_at)).toBe(30);
    expect(minutes(submitted.sla_warning_at)).toBe(20);
    const accepted = deadlinesOnAccept(policy, now);
    expect(minutes(accepted.first_response_due_at)).toBe(60);
    expect(minutes(accepted.final_answer_due_at)).toBe(180);
    expect(minutes(accepted.sla_warning_at)).toBe(50);
  });

  it('pauses the pharmacist clock while waiting for the patient and resumes exactly', () => {
    const followUp = deadlinesOnFollowUp(
      policy,
      new Date(now.getTime() + 180 * 60_000),
      now,
    );
    expect(minutes(followUp.patient_reply_due_at)).toBe(45);
    expect(minutes(followUp.final_answer_due_at)).toBe(180);
    const resumed = resumeFinalAnswerDeadline(
      followUp.final_answer_due_at,
      now,
      new Date(now.getTime() + 20 * 60_000),
    );
    expect(minutes(resumed)).toBe(200);
  });

  it('emits a breach event once and records the breach on the case', async () => {
    const harness = createInMemoryHarness();
    harness.add('ServiceCase', {
      case_id: 'case-1',
      owner_user_id: 'p1',
      assigned_provider_user_id: 'ph1',
      status: 'awaiting_assignment',
      acceptance_due_at: new Date('2026-11-06T09:00:00Z'),
      sla_warning_at: new Date('2026-11-06T08:50:00Z'),
      sla_breached_at: null,
      version: 4,
    });
    const outboxEnqueue = jest.fn().mockResolvedValue(undefined);
    const outbox = { enqueue: outboxEnqueue } as unknown as CaseOutboxService;
    const rls = {
      withService: (
        _service: string,
        work: (manager: unknown) => Promise<unknown>,
      ) => {
        void _service;
        return work(harness.manager);
      },
    } as unknown as RlsContextService;
    const service = new CaseSlaService(
      harness.dataSource,
      rls,
      outbox,
      new OperationalMetricsService(rls),
    );
    const emitted = await service.checkBreaches(
      new Date('2026-11-06T10:00:00Z'),
    );
    expect(emitted).toBe(1);
    expect(harness.repository('ServiceCase')[0].sla_breached_at).toBeInstanceOf(
      Date,
    );
    expect(harness.repository('ServiceCase')[0].version).toBe(5);
    expect(outboxEnqueue).toHaveBeenCalledWith(
      harness.manager,
      expect.objectContaining({ eventType: 'sla.breached' }),
    );
    await service.checkBreaches(new Date('2026-11-06T10:01:00Z'));
    expect(outboxEnqueue).toHaveBeenCalledTimes(1);
  });

  it('emits a warning before the deadline without claiming a breach', async () => {
    const harness = createInMemoryHarness();
    harness.add('ServiceCase', {
      case_id: 'case-2',
      owner_user_id: 'p1',
      assigned_provider_user_id: null,
      status: 'accepted',
      first_response_due_at: new Date('2026-11-06T10:30:00Z'),
      sla_warning_at: new Date('2026-11-06T10:20:00Z'),
      sla_breached_at: null,
      version: 1,
    });
    const outboxEnqueue = jest.fn().mockResolvedValue(undefined);
    const outbox = { enqueue: outboxEnqueue } as unknown as CaseOutboxService;
    const rls = {
      withService: (
        _service: string,
        work: (manager: unknown) => Promise<unknown>,
      ) => {
        void _service;
        return work(harness.manager);
      },
    } as unknown as RlsContextService;
    const service = new CaseSlaService(
      harness.dataSource,
      rls,
      outbox,
      new OperationalMetricsService(rls),
    );
    await service.checkBreaches(new Date('2026-11-06T10:25:00Z'));
    expect(outboxEnqueue).toHaveBeenCalledWith(
      harness.manager,
      expect.objectContaining({ eventType: 'sla.warning' }),
    );
    expect(harness.repository('ServiceCase')[0].sla_breached_at).toBeNull();
  });
});
