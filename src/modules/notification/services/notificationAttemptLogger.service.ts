import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { NotificationAttempt } from 'src/entities/notification/notification-attempt.entity';
import { Notification } from 'src/entities/notification/notification.entity';

@Injectable()
export class NotificationAttemptLoggerService {
  constructor(
    @InjectRepository(NotificationAttempt)
    private attemptRepo: Repository<NotificationAttempt>,
  ) {}

  async logSuccess(
    notification: Notification,
    provider: string,
    latencyMs: number,
  ) {
    await this.attemptRepo.save({
      notification_id: notification.notification_id,
      provider,
      channel: notification.channel,
      status: 'SUCCESS',
      latency_ms: latencyMs,
      error_message: null,
    });
  }

  async logFailure(
    notification: Notification,
    provider: string,
    latencyMs: number,
    error: any,
  ) {
    await this.attemptRepo.save({
      notification_id: notification.notification_id,
      provider,
      channel: notification.channel,
      status: 'FAILED',
      latency_ms: latencyMs,
      error_message: error?.message ?? 'Unknown error',
    });
  }
}
