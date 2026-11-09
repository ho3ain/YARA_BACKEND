import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { CRON_SCHEDULES } from '../../../common/scheduler/cron-schedules';
import {
  SchedulerFailureReporter,
  runGuardedCron,
} from '../../../common/scheduler/scheduler-failure';

import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';

import { NotificationCreatorService } from '../../notification/services/notificationCreator.service';
import { NotificationChannel } from '../../notification/enums/notification-channel.enum';
import {
  NotificationPriority,
  NotificationType,
} from '../../../entities/notification/notification.entity';
import { RlsContextService } from '../../security/services/rls-context.service';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { CaseOutboxEvent } from '../entities/financial.entity';
import { OutboxDeliveryAttempt } from '../entities/hardening.entity';
import { ServicePolicy } from '../entities/service-catalog.entity';
import {
  PHARMACIST_DOMAIN,
  isUniqueViolation,
  requiredObject,
  requiredPositiveInt,
  requiredString,
} from './helpers';
import { OperationalMetricsService } from './operational-metrics.service';
import { CapabilityGuardService } from './capability-guard.service';
import { NotificationTemplateResolverService } from './notification-template-resolver.service';
import { StructuredLogService } from './structured-log.service';

interface ClaimedEvent {
  outbox_id: string;
  event_type: string;
  dedupe_key: string;
  case_id: string;
  recipient_user_id: string;
  payload: Record<string, unknown>;
  attempts: number;
  aggregate_seq: number | null;
  correlation_id: string | null;
  trace_id: string | null;
  template_version: string | null;
  delivery_status: string;
}

/**
 * Transactional outbox. Domain events are written in the SAME transaction as
 * the state change; delivery is a separate, retryable, deduplicated worker.
 * Payloads contain only IDs and state codes — never health data or messages.
 */
const SYSTEM_ACTOR = {
  sub: 'system',
  user_id: 'system',
  role: 'patient',
  permissions: [],
} as AuthenticatedUser;

@Injectable()
export class CaseOutboxService {
  private readonly cronFailures = new SchedulerFailureReporter(
    new Logger(CaseOutboxService.name),
  );

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly rls: RlsContextService,
    private readonly notifications: NotificationCreatorService,
    private readonly metrics: OperationalMetricsService,
    private readonly capabilities: CapabilityGuardService,
    private readonly templates: NotificationTemplateResolverService,
    private readonly logs: StructuredLogService,
  ) {}

  private lastTemplateMissingWarnAt = 0;

  /** Called INSIDE the mutating transaction. Duplicate keys are safe replays. */
  async enqueue(
    manager: EntityManager,
    input: {
      eventType: string;
      caseId: string;
      recipientUserId: string;
      dedupeKey: string;
      payload?: Record<string, unknown>;
      correlationId?: string | null;
      traceId?: string | null;
      templateVersion?: string | null;
    },
  ): Promise<void> {
    await this.capabilities.assertEventTypeSupported(
      input.eventType,
      SYSTEM_ACTOR,
      {
        caseId: input.caseId,
        correlationId: input.correlationId ?? null,
        source: 'outbox_enqueue',
      },
      manager,
    );
    const repo = manager.getRepository(CaseOutboxEvent);
    const seq = (await repo.count({ where: { case_id: input.caseId } })) + 1;
    const row = repo.create({
      event_type: input.eventType,
      case_id: input.caseId,
      recipient_user_id: input.recipientUserId,
      dedupe_key: input.dedupeKey,
      payload: input.payload ?? {},
      status: 'pending',
      attempts: 0,
      available_at: new Date(),
      sent_at: null,
      last_error_code: null,
      aggregate_seq: seq,
      correlation_id: input.correlationId ?? null,
      trace_id: input.traceId ?? null,
      template_version: input.templateVersion ?? null,
      delivery_status: 'pending',
      dead_lettered_at: null,
      last_attempt_at: null,
    });
    try {
      await repo.save(row);
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      // A replay of the same domain event must not create a second delivery.
    }
  }

  @Cron(CRON_SCHEDULES.outboxDelivery)
  async deliverPending(): Promise<number> {
    return runGuardedCron(this.cronFailures, 'outbox-delivery', 0, () =>
      this.drain(),
    );
  }

  /** One atomic-claim batch; safe to call repeatedly (crash recovery). */
  async drain(limit = 50): Promise<number> {
    return this.rls.withService('pharmacist-ops', async (manager) => {
      const claimed = await manager.query<ClaimedEvent[]>(
        `UPDATE service_case.outbox_events SET status = 'failed', attempts = attempts + 1
         WHERE outbox_id IN (
           SELECT outbox_id FROM service_case.outbox_events
           WHERE status IN ('pending','failed') AND available_at <= now()
           ORDER BY aggregate_seq NULLS LAST, created_at
           FOR UPDATE SKIP LOCKED
           LIMIT $1
         )
         RETURNING outbox_id, event_type, dedupe_key, case_id, recipient_user_id,
                   payload, attempts, aggregate_seq, correlation_id, trace_id,
                   template_version, delivery_status`,
        [limit],
      );
      const policies = manager.getRepository(ServicePolicy);
      const policy = await policies.findOne({
        where: {
          domain: PHARMACIST_DOMAIN,
          key: 'notifications',
          active: true,
        },
      });
      const config = policy?.config ?? {};
      let delivered = 0;
      await this.metrics.increment(manager, 'outbox.pending', claimed.length);
      for (const event of claimed) {
        const outcome = await this.deliverOne(manager, event, config);
        if (outcome === 'sent') delivered += 1;
      }
      return delivered;
    });
  }

  private async deliverOne(
    manager: EntityManager,
    event: ClaimedEvent,
    config: Record<string, unknown>,
  ): Promise<'sent' | 'retry' | 'dead'> {
    const repo = manager.getRepository(CaseOutboxEvent);
    const attempts = manager.getRepository(OutboxDeliveryAttempt);
    const recordAttempt = async (
      status: 'sent' | 'failed' | 'dead' | 'skipped',
      errorCode: string | null,
    ): Promise<void> => {
      // System events without a case/outbox id cannot satisfy the child-table
      // foreign keys. Do not invent a sentinel row; skip the attempt record
      // and keep the outbox event itself failed/retryable (fail closed).
      if (!event.case_id || !event.outbox_id) return;
      await attempts.save(
        attempts.create({
          case_id: event.case_id,
          outbox_id: event.outbox_id,
          status,
          provider: 'in_app',
          error_code: errorCode,
          latency_ms: null,
        }),
      );
    };
    const retry = async (code: string): Promise<'retry' | 'dead'> => {
      let maxAttempts = 0;
      try {
        maxAttempts = requiredPositiveInt(config, 'outbox_max_attempts');
      } catch {
        // Missing product config: keep the event, never fabricate a delivery.
      }
      const attempts = Number.isFinite(Number(event.attempts))
        ? Math.max(0, Math.floor(Number(event.attempts)))
        : 0;
      const dead = maxAttempts > 0 && attempts >= maxAttempts;
      // A malformed/NULL attempt counter must NEVER produce an Invalid Date;
      // fail closed with a bounded, server-clock backoff instead.
      const backoffMinutes = Math.min(2 ** Math.min(attempts, 5), 30);
      await repo.update(
        { outbox_id: event.outbox_id },
        {
          status: dead ? 'dead' : 'failed',
          delivery_status: dead ? 'dead' : 'failed',
          last_error_code: code,
          available_at: new Date(Date.now() + backoffMinutes * 60_000),
          last_attempt_at: new Date(),
          dead_lettered_at: dead ? new Date() : null,
        },
      );
      await recordAttempt(dead ? 'dead' : 'failed', code);
      await this.metrics.increment(
        manager,
        dead ? 'outbox.dead_letter' : 'outbox.failed',
      );
      if (dead) await this.metrics.increment(manager, 'notification.failed');
      return dead ? 'dead' : 'retry';
    };

    const resolution = await this.templates.recordMissing(
      manager,
      event.event_type,
      config,
    );
    if (!resolution.configured) {
      // BOOT-LOG-001: notification templates/locale are still an OPEN owner
      // decision. The event stays failed/retryable (fail closed, no delivery),
      // but the WARN is throttled to once per 5 minutes instead of twice per
      // minute for every pending outbox row.
      const now = Date.now();
      if (now - this.lastTemplateMissingWarnAt >= 5 * 60_000) {
        this.lastTemplateMissingWarnAt = now;
        this.logs.warn({
          event: 'outbox.template_missing',
          caseId: event.case_id,
          correlationId: event.correlation_id,
          worker: 'outbox-worker',
          reason_code: resolution.reason,
          expected_fail_closed: true,
          owner_decision_key: 'notification_templates_locale',
        });
      }
      return retry(resolution.reason);
    }
    let templates: Record<string, unknown>;
    try {
      templates = requiredObject(config, 'templates');
    } catch {
      return retry('NOTIFICATION_POLICY_NOT_CONFIGURED');
    }
    try {
      const template = templates[event.event_type];
      if (
        typeof template !== 'object' ||
        template === null ||
        Array.isArray(template) ||
        typeof (template as { subject?: unknown }).subject !== 'string' ||
        typeof (template as { body?: unknown }).body !== 'string'
      ) {
        return retry('NOTIFICATION_POLICY_NOT_CONFIGURED');
      }
      let templateVersion: string;
      try {
        templateVersion = requiredString(config, 'template_version');
      } catch {
        return retry('NOTIFICATION_POLICY_NOT_CONFIGURED');
      }
      const subject = (template as { subject: string }).subject;
      const body = (template as { body: string }).body;
      await this.notifications.create({
        user_id: event.recipient_user_id,
        custom_subject: subject,
        custom_body: body,
        channels: [NotificationChannel.IN_APP],
        type: NotificationType.SYSTEM,
        priority: NotificationPriority.MEDIUM,
        metadata: {
          category: 'pharmacist_services',
          event: event.event_type,
          entity_id: event.case_id,
          template_version: templateVersion,
          correlation_id: event.correlation_id,
          trace_id: event.trace_id,
        },
        idempotency_key: `pharmacist-services:${event.dedupe_key}`,
      });
      await repo.update(
        { outbox_id: event.outbox_id },
        {
          status: 'sent',
          sent_at: new Date(),
          last_error_code: null,
          delivery_status: 'sent',
          template_version: templateVersion,
          last_attempt_at: new Date(),
        },
      );
      await recordAttempt('sent', null);
      await this.metrics.increment(manager, 'outbox.sent');
      return 'sent';
    } catch (error) {
      // Error category/code only: provider errors may contain bodies/PII.
      this.logs.error(
        {
          event: 'outbox.delivery_failed',
          caseId: event.case_id,
          correlationId: event.correlation_id,
          worker: 'outbox-worker',
          error_category: this.logs.classify(error),
          event_type: event.event_type,
        },
        error,
      );
      return retry('NOTIFICATION_DELIVERY_FAILED');
    }
  }
}
