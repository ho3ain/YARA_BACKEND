import { NotificationCreatorService } from '../../notification/services/notificationCreator.service';
import { RlsContextService } from '../../security/services/rls-context.service';
import {
  createInMemoryHarness,
  type InMemoryHarness,
} from '../testing/in-memory-data-source';
import { CaseOutboxService } from './outbox.service';
import { OperationalMetricsService } from './operational-metrics.service';
import { CapabilityGuardService } from './capability-guard.service';
import { NotificationTemplateResolverService } from './notification-template-resolver.service';
import { StructuredLogService } from './structured-log.service';

interface Claimed {
  outbox_id: string;
  event_type: string;
  dedupe_key: string;
  case_id: string;
  recipient_user_id: string;
  payload: Record<string, unknown>;
  attempts: number;
}

function claimQuery(harness: InMemoryHarness) {
  harness.queryImpl.current = (sql: string) => {
    if (!sql.includes('UPDATE service_case.outbox_events')) {
      return Promise.resolve([]);
    }
    const now = Date.now();
    const rows = harness
      .repository('CaseOutboxEvent')
      .filter(
        (row) =>
          (row.status === 'pending' || row.status === 'failed') &&
          new Date(row.available_at as string | number | Date).getTime() <= now,
      )
      .slice(0, 50);
    const claimed: Claimed[] = [];
    for (const row of rows) {
      row.status = 'failed';
      row.attempts = Number(row.attempts ?? 0) + 1;
      claimed.push({
        outbox_id: row.outbox_id as string,
        event_type: row.event_type as string,
        dedupe_key: row.dedupe_key as string,
        case_id: row.case_id as string,
        recipient_user_id: row.recipient_user_id as string,
        payload: (row.payload ?? {}) as Record<string, unknown>,
        attempts: Number(row.attempts),
      });
    }
    return Promise.resolve(claimed);
  };
}

function setup(withTemplates = true) {
  const harness = createInMemoryHarness();
  claimQuery(harness);
  harness.add('ServicePolicy', {
    domain: 'pharmacist_services',
    key: 'notifications',
    version: 1,
    active: true,
    config: {
      template_version: 'test-notifications-v1',
      outbox_max_attempts: 3,
      templates: withTemplates
        ? {
            'case.submitted': {
              subject: 'پرونده ثبت شد',
              body: 'وضعیت پرونده تغییر کرد',
            },
          }
        : {},
    },
  });
  const notificationCreate = jest.fn().mockResolvedValue({});
  const notifications = {
    create: notificationCreate,
  } as unknown as NotificationCreatorService;
  const rls = {
    withService: (
      service: string,
      work: (manager: unknown) => Promise<unknown>,
    ) => {
      void service;
      return work(harness.manager);
    },
  } as unknown as RlsContextService;
  const metrics = new OperationalMetricsService(rls);
  const capabilities = {
    assertEventTypeSupported: jest.fn().mockResolvedValue(undefined),
  } as unknown as CapabilityGuardService;
  const templates = new NotificationTemplateResolverService(metrics);
  const logs = {
    warn: jest.fn(),
    error: jest.fn(),
    classify: () => 'internal',
  } as unknown as StructuredLogService;
  const service = new CaseOutboxService(
    harness.dataSource,
    rls,
    notifications,
    metrics,
    capabilities,
    templates,
    logs,
  );
  return { harness, notifications, service, notificationCreate };
}

describe('Transactional Outbox — deduplication, retry and privacy', () => {
  it('writes a domain event once even when the mutation is retried', async () => {
    const { harness, service } = setup();
    await service.enqueue(harness.manager, {
      eventType: 'case.submitted',
      caseId: 'case-1',
      recipientUserId: 'p1',
      dedupeKey: 'case-1:submit:1',
      payload: { case_id: 'case-1', status: 'awaiting_payment' },
    });
    await service.enqueue(harness.manager, {
      eventType: 'case.submitted',
      caseId: 'case-1',
      recipientUserId: 'p1',
      dedupeKey: 'case-1:submit:1',
      payload: { case_id: 'case-1', status: 'awaiting_payment' },
    });
    expect(harness.repository('CaseOutboxEvent')).toHaveLength(1);
  });

  it('delivers through the canonical notification creator and a repeated job claims nothing', async () => {
    const { harness, service, notificationCreate } = setup();
    harness.add('CaseOutboxEvent', {
      outbox_id: 'outbox-1',
      event_type: 'case.submitted',
      dedupe_key: 'case-1:submit:1',
      case_id: 'case-1',
      recipient_user_id: 'p1',
      payload: { case_id: 'case-1', status: 'awaiting_payment' },
      status: 'pending',
      attempts: 0,
      available_at: new Date(Date.now() - 1000),
      sent_at: null,
      last_error_code: null,
    });
    expect(await service.drain()).toBe(1);
    expect(harness.repository('CaseOutboxEvent')[0].status).toBe('sent');
    expect(notificationCreate).toHaveBeenCalledTimes(1);
    const notificationCalls = notificationCreate.mock.calls as unknown as Array<
      [Record<string, unknown>]
    >;
    expect(notificationCalls[0][0].idempotency_key).toBe(
      'pharmacist-services:case-1:submit:1',
    );
    expect(await service.drain()).toBe(0);
    expect(notificationCreate).toHaveBeenCalledTimes(1);
  });

  it('keeps an event retryable when the approved notification text is missing', async () => {
    const { harness, service, notificationCreate } = setup(false);
    harness.add('CaseOutboxEvent', {
      outbox_id: 'outbox-2',
      event_type: 'case.submitted',
      dedupe_key: 'case-2:submit:1',
      case_id: 'case-2',
      recipient_user_id: 'p1',
      payload: { case_id: 'case-2', status: 'awaiting_payment' },
      status: 'pending',
      attempts: 0,
      available_at: new Date(Date.now() - 1000),
      sent_at: null,
      last_error_code: null,
    });
    expect(await service.drain()).toBe(0);
    expect(notificationCreate).not.toHaveBeenCalled();
    const row = harness.repository('CaseOutboxEvent')[0];
    expect(row.status).toBe('failed');
    expect(row.last_error_code).toBe('NOTIFICATION_TEMPLATE_NOT_APPROVED');
    expect(row.attempts).toBe(1);
  });

  it('retries a failed event after recovery without duplicating delivery', async () => {
    const { harness, service, notificationCreate } = setup();
    harness.add('CaseOutboxEvent', {
      outbox_id: 'outbox-3',
      event_type: 'case.submitted',
      dedupe_key: 'case-3:submit:1',
      case_id: 'case-3',
      recipient_user_id: 'p1',
      payload: { case_id: 'case-3' },
      status: 'failed',
      attempts: 1,
      available_at: new Date(Date.now() - 1000),
      sent_at: null,
      last_error_code: 'NOTIFICATION_DELIVERY_FAILED',
    });
    expect(await service.drain()).toBe(1);
    expect(notificationCreate).toHaveBeenCalledTimes(1);
    expect(harness.repository('CaseOutboxEvent')[0].status).toBe('sent');
  });

  it('never stores health content in outbox payloads', async () => {
    const { harness, service } = setup();
    await service.enqueue(harness.manager, {
      eventType: 'message.sent',
      caseId: 'case-4',
      recipientUserId: 'p1',
      dedupeKey: 'case-4:msg:1',
      payload: { case_id: 'case-4', status: 'in_consultation' },
    });
    const payload = harness.repository('CaseOutboxEvent')[0].payload as Record<
      string,
      unknown
    >;
    expect(Object.keys(payload).sort()).toEqual(['case_id', 'status']);
    expect(JSON.stringify(payload)).not.toContain('question');
  });
});
