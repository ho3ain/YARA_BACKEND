import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { NotificationAttempt } from 'src/entities/notification/notification-attempt.entity';
import { Notification } from 'src/entities/notification/notification.entity';
import { randomUUID } from 'crypto';

/**
 * Notification Attempt Logger (legacy adapter).
 *
 * The new canonical dispatch path uses `NotificationClaimService` for
 * atomic state transitions. This service remains as a convenience for
 * ad-hoc logging (e.g. tests, manual re-runs).
 *
 * Status values follow the canonical `NotificationAttemptStatus`:
 * `PROVIDER_ACCEPTED`, `DELIVERED`, `REJECTED`, `FAILED`, `DEAD_LETTERED`.
 */
@Injectable()
export class NotificationAttemptLoggerService {
  constructor(
    @InjectRepository(NotificationAttempt)
    private attemptRepo: Repository<NotificationAttempt>,
  ) {}

  async logAccepted(
    notification: Notification,
    provider: string,
    latencyMs: number,
  ) {
    await this.attemptRepo.save({
      notification_id: notification.notification_id,
      attempt_number: await this.nextAttemptNumber(
        notification.notification_id,
      ),
      channel: notification.channel,
      provider,
      status: 'PROVIDER_ACCEPTED',
      latency_ms: latencyMs,
      error_message: null,
      user_id: notification.user_id,
      patient_id: notification.patient_id ?? null,
      reminder_id: notification.reminder_id ?? null,
      reminder_occurrence_id: notification.reminder_occurrence_id ?? null,
      idempotency_key: `manual-${randomUUID()}`,
    });
  }

  async logDelivered(
    notification: Notification,
    provider: string,
    latencyMs: number,
  ) {
    await this.attemptRepo.save({
      notification_id: notification.notification_id,
      attempt_number: await this.nextAttemptNumber(
        notification.notification_id,
      ),
      channel: notification.channel,
      provider,
      status: 'DELIVERED',
      latency_ms: latencyMs,
      error_message: null,
      user_id: notification.user_id,
      patient_id: notification.patient_id ?? null,
      reminder_id: notification.reminder_id ?? null,
      reminder_occurrence_id: notification.reminder_occurrence_id ?? null,
      idempotency_key: `manual-${randomUUID()}`,
    });
  }

  async logFailure(
    notification: Notification,
    provider: string,
    latencyMs: number,
    error: unknown,
  ) {
    const errorMessage =
      error instanceof Error ? error.message : 'Unknown error';
    await this.attemptRepo.save({
      notification_id: notification.notification_id,
      attempt_number: await this.nextAttemptNumber(
        notification.notification_id,
      ),
      channel: notification.channel,
      provider,
      status: 'FAILED',
      latency_ms: latencyMs,
      error_message: errorMessage,
      user_id: notification.user_id,
      patient_id: notification.patient_id ?? null,
      reminder_id: notification.reminder_id ?? null,
      reminder_occurrence_id: notification.reminder_occurrence_id ?? null,
      idempotency_key: `manual-${randomUUID()}`,
    });
  }

  private async nextAttemptNumber(notificationId: string): Promise<number> {
    const last = await this.attemptRepo.findOne({
      where: { notification_id: notificationId },
      order: { attempt_number: 'DESC' },
    });
    return (last?.attempt_number ?? 0) + 1;
  }
}
