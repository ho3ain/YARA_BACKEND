import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, QueryFailedError, Repository } from 'typeorm';
import { Notification } from 'src/entities/notification/notification.entity';
import { NotificationAttempt } from 'src/entities/notification/notification-attempt.entity';
import { NotificationStatus } from '../enums/notification-status.enum';
import { NotificationChannel } from '../enums/notification-channel.enum';
import { NotificationRateLimiterService } from './notificationRateLimiter.service';
import { NotificationMetricsService } from './notificationMetrics.service';
import { NotificationClaimService } from './notificationClaim.service';
import { NotificationAuthorizationService } from './notification-authorization.service';
import {
  NotificationProvider,
  ProviderResult,
} from '../providers/notificationProvider.interface';
import { SmsProviderService } from '../providers/smsProvider.service';
import { EmailProviderService } from '../providers/emailProvider.service';
import { PushProviderService } from '../providers/pushProvider.service';

/**
 * Notification Dispatcher (NOT-005, NOT-006).
 *
 * Responsibilities:
 *   1. Create the canonical NotificationAttempt record (with idempotency_key).
 *   2. Atomically claim the attempt (NOT-005).
 *   3. Invoke the provider.
 *   4. Map the ProviderResult to NotificationAttempt.status and
 *      Notification.status (NOT-006).
 *
 * `PROVIDER_ACCEPTED` is distinct from `DELIVERED`. Providers that do
 * not support delivery confirmation can never transition a Notification
 * to DELIVERED; that requires a webhook/callback handled by
 * NotificationDeliveryService (out of scope for the dispatcher).
 */
@Injectable()
export class NotificationDispatcherService {
  private readonly logger = new Logger(NotificationDispatcherService.name);

  constructor(
    private rateLimiter: NotificationRateLimiterService,
    private metrics: NotificationMetricsService,
    private claimService: NotificationClaimService,
    private smsProvider: SmsProviderService,
    private emailProvider: EmailProviderService,
    private pushProvider: PushProviderService,
    private readonly authorization: NotificationAuthorizationService,
    private readonly dataSource: DataSource,
    @InjectRepository(NotificationAttempt)
    private readonly attemptRepo: Repository<NotificationAttempt>,
    @InjectRepository(Notification)
    private readonly notificationRepo: Repository<Notification>,
  ) {}

  /**
   * Creates an attempt for the notification and dispatches it.
   * Idempotent: if an attempt with the same idempotency_key already
   * exists for this notification, that attempt is reused.
   */
  async dispatchNotification(notification: Notification): Promise<void> {
    // Do not deduplicate by user/template/time: distinct notifications can
    // legitimately share all of those fields. A durable per-notification
    // attempt key and atomic claim below provide the actual identity boundary.
    if (!this.rateLimiter.allow()) {
      throw new Error('Rate limit exceeded');
    }

    const attempt = await this.getOrCreateAttempt(notification);

    const claimToken = await this.claimService.tryClaim(attempt.attempt_id);
    if (!claimToken) {
      this.logger.warn(
        `Could not claim attempt ${attempt.attempt_id}; another worker holds it`,
      );
      return;
    }

    const started = await this.claimService.startProcessing(
      attempt.attempt_id,
      claimToken,
    );
    if (!started) {
      this.logger.warn(
        `Claim ${claimToken} for ${attempt.attempt_id} was invalidated before start`,
      );
      return;
    }

    const provider = this.selectProvider(notification.channel);
    const providerName = provider.getName();
    const startTime = Date.now();

    let result: ProviderResult;
    try {
      result = await this.dataSource.transaction(async (manager) => {
        const current = await manager.getRepository(Notification).findOne({
          where: { notification_id: notification.notification_id },
        });
        if (!current)
          return {
            status: 'REJECTED' as const,
            error_code: 'SUBJECT_ACCESS_DENIED',
          };
        const decision = await this.authorization.authorizeDelivery(
          current,
          manager,
        );
        if (!decision.allowed) {
          return {
            status: 'REJECTED' as const,
            error_code: decision.errorCode ?? 'SUBJECT_ACCESS_DENIED',
            error_message: 'Notification delivery is no longer authorized',
          };
        }
        // External-channel previews are neutral by default. Do not pass clinical
        // identifiers or free-text metadata through to a push/email/SMS provider.
        const safe = current.patient_id
          ? Object.assign(new Notification(), current, {
              custom_subject: 'یادآوری یارا',
              custom_body: 'برای مشاهده جزئیات وارد یارا شوید.',
              metadata: null,
              template_id: null,
              patient_id: null,
              reminder_id: null,
              reminder_occurrence_id: null,
              medication_plan_id: null,
              patient_medication_id: null,
              symptom_plan_id: null,
              activity_plan_id: null,
              measurement_plan_id: null,
            })
          : current;
        return provider.send(safe);
      });
    } catch (err) {
      const latency = Date.now() - startTime;
      const errorMessage = err instanceof Error ? err.message : String(err);
      const finalised = await this.claimService.finalise(
        attempt.attempt_id,
        claimToken,
        'FAILED',
        {
          latency_ms: latency,
          error_message: errorMessage,
          error_code: 'PROVIDER_EXCEPTION',
        },
      );
      if (finalised) {
        await this.notificationRepo.update(notification.notification_id, {
          status: NotificationStatus.FAILED,
        });
        this.metrics.incrementFailed();
      }
      this.logger.error(
        `Provider ${providerName} threw for notification ${notification.notification_id}: ${errorMessage}`,
      );
      return;
    }

    const latency = Date.now() - startTime;
    const supportsDeliveryConfirmation =
      provider.supportsDeliveryConfirmation();
    const nextAttemptStatus = this.mapProviderResultToAttemptStatus(
      result.status,
      supportsDeliveryConfirmation,
    );
    const nextNotificationStatus = this.mapProviderResultToNotificationStatus(
      result.status,
      supportsDeliveryConfirmation,
    );

    const finalised = await this.claimService.finalise(
      attempt.attempt_id,
      claimToken,
      nextAttemptStatus,
      {
        latency_ms: latency,
        error_message: result.error_message,
        error_code: result.error_code,
        provider_response: {
          provider_message_id: result.provider_message_id,
          ...(result.metadata ?? {}),
        },
      },
    );

    if (!finalised) {
      // Another worker replaced the claim; this stale worker must not
      // overwrite the canonical notification state with its result.
      this.logger.warn(
        `Attempt ${attempt.attempt_id} lost its claim before finalisation`,
      );
      return;
    }

    await this.notificationRepo.update(notification.notification_id, {
      status: nextNotificationStatus,
      // OPS-100: sent_at marks an actual provider acceptance (SENT/DELIVERED)
      // — a FAILED outcome must never carry a sent timestamp.
      sent_at:
        nextNotificationStatus === NotificationStatus.SENT ||
        nextNotificationStatus === NotificationStatus.DELIVERED
          ? new Date()
          : (notification.sent_at ?? null),
      delivered_at:
        nextNotificationStatus === NotificationStatus.DELIVERED
          ? new Date()
          : (notification.delivered_at ?? null),
    });

    if (
      nextNotificationStatus === NotificationStatus.SENT ||
      nextNotificationStatus === NotificationStatus.DELIVERED
    ) {
      this.metrics.incrementSent();
    }
  }

  private async getOrCreateAttempt(
    notification: Notification,
  ): Promise<NotificationAttempt> {
    const idempotencyKey = `notif-${notification.notification_id}-${notification.channel}`;

    const existing = await this.attemptRepo.findOne({
      where: { idempotency_key: idempotencyKey },
    });
    if (existing) return existing;

    const last = await this.attemptRepo.findOne({
      where: { notification_id: notification.notification_id },
      order: { attempt_number: 'DESC' },
    });
    const nextNumber = (last?.attempt_number ?? 0) + 1;

    try {
      return await this.attemptRepo.save(
        this.attemptRepo.create({
          notification_id: notification.notification_id,
          attempt_number: nextNumber,
          channel: notification.channel,
          provider: this.providerNameForChannel(notification.channel),
          status: 'PROCESSING',
          user_id: notification.user_id,
          patient_id: notification.patient_id ?? null,
          reminder_id: notification.reminder_id ?? null,
          reminder_occurrence_id: notification.reminder_occurrence_id ?? null,
          idempotency_key: idempotencyKey,
        }),
      );
    } catch (error) {
      // Concurrent creators can both miss the initial lookup. The unique
      // constraint selects a winner; re-read only this specific conflict.
      const driver =
        error instanceof QueryFailedError
          ? (error.driverError as { code?: string; constraint?: string })
          : undefined;
      if (
        driver?.code === '23505' &&
        driver.constraint === 'UQ_notification_attempt_idempotency_key'
      ) {
        const winner = await this.attemptRepo.findOne({
          where: { idempotency_key: idempotencyKey },
        });
        if (winner) return winner;
      }
      throw error;
    }
  }

  private selectProvider(channel: NotificationChannel): NotificationProvider {
    switch (channel) {
      case NotificationChannel.SMS:
        return this.smsProvider;
      case NotificationChannel.EMAIL:
        return this.emailProvider;
      case NotificationChannel.PUSH:
        return this.pushProvider;
      case NotificationChannel.IN_APP:
        // IN_APP is a database-only channel; should not go through the
        // dispatcher. The creator service can short-circuit IN_APP
        // before reaching here.
        throw new Error(
          'IN_APP notifications do not require provider dispatch',
        );
      default:
        throw new Error('Unsupported channel');
    }
  }

  private providerNameForChannel(channel: NotificationChannel): string {
    switch (channel) {
      case NotificationChannel.SMS:
        return this.smsProvider.getName();
      case NotificationChannel.EMAIL:
        return this.emailProvider.getName();
      case NotificationChannel.PUSH:
        return this.pushProvider.getName();
      default:
        return 'IN_APP';
    }
  }

  private mapProviderResultToAttemptStatus(
    s: ProviderResult['status'],
    supportsDeliveryConfirmation: boolean,
  ): 'PROVIDER_ACCEPTED' | 'DELIVERED' | 'REJECTED' | 'FAILED' {
    switch (s) {
      case 'ACCEPTED':
        return 'PROVIDER_ACCEPTED';
      case 'DELIVERED':
        return supportsDeliveryConfirmation ? 'DELIVERED' : 'PROVIDER_ACCEPTED';
      case 'REJECTED':
        return 'REJECTED';
      case 'FAILED':
      case 'UNKNOWN':
      default:
        // OPS-100: UNKNOWN must never be recorded as PROVIDER_ACCEPTED —
        // the attempt schema has no UNKNOWN value and the only truthful
        // representation of "we could not establish the outcome" here is
        // FAILED (the provider_result error_code carries the reason).
        return 'FAILED';
    }
  }

  private mapProviderResultToNotificationStatus(
    s: ProviderResult['status'],
    supportsDeliveryConfirmation: boolean,
  ): NotificationStatus {
    switch (s) {
      case 'ACCEPTED':
        return NotificationStatus.SENT;
      case 'DELIVERED':
        return supportsDeliveryConfirmation
          ? NotificationStatus.DELIVERED
          : NotificationStatus.SENT;
      case 'REJECTED':
      case 'FAILED':
      case 'UNKNOWN':
      default:
        // OPS-100: an undetermined provider outcome is NOT a sent message.
        return NotificationStatus.FAILED;
    }
  }
}
