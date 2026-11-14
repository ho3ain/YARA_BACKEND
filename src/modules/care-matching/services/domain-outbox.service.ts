import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { randomUUID } from 'crypto';
import { EntityManager } from 'typeorm';

import { CRON_SCHEDULES } from '../../../common/scheduler/cron-schedules';
import {
  SchedulerFailureReporter,
  runGuardedCron,
} from '../../../common/scheduler/scheduler-failure';
import {
  NotificationPriority,
  NotificationType,
} from '../../../entities/notification/notification.entity';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { NotificationChannel } from '../../notification/enums/notification-channel.enum';
import { NotificationCreatorService } from '../../notification/services/notificationCreator.service';
import { RlsContextService } from '../../security/services/rls-context.service';
import { CapabilityGuardService } from '../../service-case/services/capability-guard.service';
import { CaseOutboxService } from '../../service-case/services/outbox.service';
import {
  DomainOutboxAttempt,
  DomainOutboxEvent,
} from '../entities/matching.entities';

const SYSTEM_ACTOR = {
  sub: 'system',
  user_id: 'system',
  role: 'patient',
  permissions: [],
} as AuthenticatedUser;

const EVENT_MESSAGES_FA: Record<string, { subject: string; body: string }> = {
  'safety.assessment.completed': {
    subject: 'نتیجه ارزیابی ایمنی درخواست مراقبت',
    body: 'ارزیابی ایمنی درخواست مراقبت شما با موفقیت تکمیل شد.',
  },
  'safety.emergency.triggered': {
    subject: 'هشدار فوری ایمنی: نیاز به مراجعه به اورژانس',
    body: 'بر اساس اطلاعات ثبت‌شده، لازم است فوراً به اورژانس مراجعه کنید یا با ۱۱۵ تماس بگیرید.',
  },
  'safety.escalation.created': {
    subject: 'ارجاع درخواست به صف بازبینی بالینی فوری',
    body: 'درخواست شما برای بررسی تکمیلی ایمنی به تیم بالینی ارجاع داده شد.',
  },
  'safety.escalation.resolved': {
    subject: 'به‌روزرسانی نتیجه بازبینی بالینی ایمنی',
    body: 'وضعیت بازبینی بالینی درخواست مراقبت شما به‌روزرسانی شد.',
  },
  'care_match.offer.sent': {
    subject: 'پیشنهاد جدید پذیرش درخواست مراقبت',
    body: 'یک پیشنهاد جدید تطبیق مراقبت برای بررسی و پاسخ شما ثبت شده است.',
  },
  'care_match.patient_confirmation_required': {
    subject: 'متخصص آماده است؛ تایید نهایی شما نیاز است',
    body: 'متخصص پیشنهادی درخواست را پذیرفته است. لطفاً برای نهایی‌سازی تخصیص، انتخاب را تایید کنید.',
  },
  'care_assignment.created': {
    subject: 'تخصیص متخصص مراقبت نهایی شد',
    body: 'تخصیص متخصص برای درخواست مراقبت شما تکمیل شد و آماده شروع جلسه است.',
  },
  'care_request.no_eligible_provider': {
    subject: 'عدم یافتن متخصص واجد شرایط در زمان فعلی',
    body: 'در حال حاضر متخصص واجد شرایطی برای درخواست شما یافت نشد؛ می‌توانید بعداً مجدداً تلاش کنید.',
  },
};

@Injectable()
export class DomainOutboxService {
  private readonly cronFailures = new SchedulerFailureReporter(
    new Logger(DomainOutboxService.name),
  );

  constructor(
    private readonly rls: RlsContextService,
    private readonly capabilities: CapabilityGuardService,
    private readonly notifications: NotificationCreatorService,
    private readonly caseOutbox: CaseOutboxService,
  ) {}

  async enqueue(
    manager: EntityManager,
    input: {
      eventType: string;
      aggregateType: string;
      aggregateId: string;
      careRequestId?: string | null;
      serviceCaseId?: string | null;
      recipientUserId: string;
      dedupeKey: string;
      correlationId?: string | null;
      payload?: Record<string, unknown>;
    },
  ): Promise<void> {
    await this.capabilities.assertEventTypeSupported(
      input.eventType,
      SYSTEM_ACTOR,
      {
        caseId: input.serviceCaseId ?? undefined,
        correlationId: input.correlationId ?? null,
        source: 'care_matching_outbox',
      },
      manager,
    );

    const repo = manager.getRepository(DomainOutboxEvent);
    const existing = await repo.findOne({
      where: { dedupe_key: input.dedupeKey },
    });
    if (!existing) {
      await repo.save(
        repo.create({
          outbox_id: randomUUID(),
          event_type: input.eventType,
          aggregate_type: input.aggregateType,
          aggregate_id: input.aggregateId,
          care_request_id: input.careRequestId ?? null,
          service_case_id: input.serviceCaseId ?? null,
          recipient_user_id: input.recipientUserId,
          dedupe_key: input.dedupeKey,
          correlation_id: input.correlationId ?? null,
          payload: input.payload ?? {},
          status: 'pending',
          available_at: new Date(),
        }),
      );
    }

    // Bridge case-bound domain events to the canonical service_case.outbox_events
    if (input.serviceCaseId) {
      const serviceCaseId = input.serviceCaseId;
      await this.rls.withService('pharmacist-ops', (svcMgr) =>
        this.caseOutbox.enqueue(svcMgr, {
          eventType: input.eventType,
          caseId: serviceCaseId,
          recipientUserId: input.recipientUserId,
          dedupeKey: `bridge:${input.dedupeKey}`,
          payload: input.payload,
          correlationId: input.correlationId ?? null,
        }),
      );
    }
  }

  @Cron(CRON_SCHEDULES.outboxDelivery)
  async deliverCron(): Promise<number> {
    return runGuardedCron(
      this.cronFailures,
      'domain-outbox-delivery',
      0,
      async () => (await this.dispatchPending()).sent,
    );
  }

  async dispatchPending(limit = 50): Promise<{
    claimed: number;
    sent: number;
    failed: number;
  }> {
    return this.rls.withService('matching-engine', async (manager) => {
      type ClaimedDomainOutboxRow = {
        outbox_id: string;
        event_type: string;
        aggregate_type: string;
        aggregate_id: string;
        care_request_id: string | null;
        service_case_id: string | null;
        recipient_user_id: string;
        dedupe_key: string;
        attempts: number;
      };
      const rawClaimed = await manager.query<unknown>(
        `UPDATE care_matching.domain_outbox_events
         SET status = 'processing', attempts = attempts + 1
         WHERE outbox_id IN (
           SELECT outbox_id
           FROM care_matching.domain_outbox_events
           WHERE status IN ('pending','failed') AND available_at <= now()
           ORDER BY created_at ASC
           FOR UPDATE SKIP LOCKED
           LIMIT $1
         )
         RETURNING outbox_id, event_type, aggregate_type, aggregate_id,
                   care_request_id, service_case_id, recipient_user_id,
                   dedupe_key, attempts`,
        [limit],
      );
      const claimed: ClaimedDomainOutboxRow[] = (
        Array.isArray(rawClaimed) && Array.isArray(rawClaimed[0])
          ? (rawClaimed[0] as ClaimedDomainOutboxRow[])
          : Array.isArray(rawClaimed)
            ? (rawClaimed as ClaimedDomainOutboxRow[])
            : []
      ).filter((row) => Boolean(row && typeof row.outbox_id === 'string'));

      let sent = 0;
      let failed = 0;
      const attemptRepo = manager.getRepository(DomainOutboxAttempt);
      const eventRepo = manager.getRepository(DomainOutboxEvent);

      for (const ev of claimed) {
        const msg = EVENT_MESSAGES_FA[ev.event_type] ?? {
          subject: 'به‌روزرسانی وضعیت درخواست مراقبت',
          body: 'تغییری در وضعیت درخواست مراقبت شما ثبت شد.',
        };
        try {
          await this.notifications.create({
            user_id: ev.recipient_user_id,
            custom_subject: msg.subject,
            custom_body: msg.body,
            channels: [NotificationChannel.IN_APP],
            type: NotificationType.SYSTEM,
            priority:
              ev.event_type === 'safety.emergency.triggered'
                ? NotificationPriority.URGENT
                : NotificationPriority.MEDIUM,
            metadata: {
              category: 'care_matching_safety',
              event: ev.event_type,
              aggregate_type: ev.aggregate_type,
              aggregate_id: ev.aggregate_id,
              care_request_id: ev.care_request_id,
            },
            idempotency_key: `care-matching:${ev.dedupe_key}`,
          });

          await eventRepo.update(
            { outbox_id: ev.outbox_id },
            { status: 'sent', sent_at: new Date(), last_error_code: null },
          );
          await attemptRepo.save(
            attemptRepo.create({
              attempt_id: randomUUID(),
              outbox_id: ev.outbox_id,
              status: 'sent',
              error_code: null,
            }),
          );
          sent += 1;
        } catch (err) {
          const isDead = Number(ev.attempts) >= 5;
          await eventRepo.update(
            { outbox_id: ev.outbox_id },
            {
              status: isDead ? 'dead' : 'failed',
              last_error_code:
                err instanceof Error ? err.message.slice(0, 180) : 'ERR',
              available_at: new Date(Date.now() + 60_000),
            },
          );
          await attemptRepo.save(
            attemptRepo.create({
              attempt_id: randomUUID(),
              outbox_id: ev.outbox_id,
              status: isDead ? 'dead' : 'failed',
              error_code: 'DELIVERY_ERROR',
            }),
          );
          failed += 1;
        }
      }

      return { claimed: claimed.length, sent, failed };
    });
  }

  async listEvents(actor: AuthenticatedUser, limit = 100) {
    return this.rls.withActor(async (manager) => {
      return manager.getRepository(DomainOutboxEvent).find({
        order: { created_at: 'DESC' },
        take: Math.min(limit, 200),
      });
    }, actor.user_id);
  }
}
