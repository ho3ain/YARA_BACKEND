import { Injectable, Logger } from '@nestjs/common';
import { Notification } from 'src/entities/notification/notification.entity';

import { NotificationChannel } from '../enums/notification-channel.enum';
import { NotificationStatus } from '../enums/notification-status.enum';

import { NotificationDedupService } from './notificationDedup.service';
import { NotificationRateLimiterService } from './notificationRateLimiter.service';
import { NotificationMetricsService } from './notificationMetrics.service';
import { NotificationAttemptLoggerService } from './notificationAttemptLogger.service';

import { SmsProviderService } from '../providers/smsProvider.service';
import { EmailProviderService } from '../providers/emailProvider.service';
import { PushProviderService } from '../providers/pushProvider.service';

@Injectable()
export class NotificationDispatcherService {
  private readonly logger = new Logger(NotificationDispatcherService.name);

  constructor(
    private dedupService: NotificationDedupService,
    private rateLimiter: NotificationRateLimiterService,
    private metrics: NotificationMetricsService,
    private attemptLogger: NotificationAttemptLoggerService,

    private smsProvider: SmsProviderService,
    private emailProvider: EmailProviderService,
    private pushProvider: PushProviderService,
  ) {}

  async dispatchNotification(notification: Notification): Promise<void> {
    const dedupKey = `${notification.user_id}_${notification.channel}_${notification.template_id}`;

    if (this.dedupService.isDuplicate(dedupKey, 30)) {
      this.logger.warn(`Duplicate notification skipped: ${dedupKey}`);
      return;
    }

    if (!this.rateLimiter.allow()) {
      throw new Error('Rate limit exceeded');
    }

    const startTime = Date.now();
    let providerName = 'UNKNOWN';

    try {
      switch (notification.channel) {
        case NotificationChannel.SMS:
          providerName = this.smsProvider.getName();
          await this.smsProvider.send(notification);
          break;

        case NotificationChannel.EMAIL:
          providerName = this.emailProvider.getName();
          await this.emailProvider.send(notification);
          break;

        case NotificationChannel.PUSH:
          providerName = this.pushProvider.getName();
          await this.pushProvider.send(notification);
          break;

        case NotificationChannel.IN_APP:
          providerName = 'IN_APP';
          break;

        default:
          throw new Error('Unsupported channel');
      }

      const latency = Date.now() - startTime;

      notification.status = NotificationStatus.SENT;
      this.metrics.incrementSent();

      await this.attemptLogger.logSuccess(notification, providerName, latency);
    } catch (error) {
      const latency = Date.now() - startTime;

      notification.status = NotificationStatus.FAILED;
      this.metrics.incrementFailed();

      await this.attemptLogger.logFailure(
        notification,
        providerName,
        latency,
        error,
      );

      this.logger.error('Notification dispatch failed', error);
      throw error;
    }
  }
}
