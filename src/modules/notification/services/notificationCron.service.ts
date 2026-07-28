import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { Notification as NotificationEntity } from '../../../entities/notification/notification.entity';

import { NotificationDispatcherService } from './notificationDispatcher.service';
import { NotificationStatusService } from './notificationStatus.service';
import { NotificationStatus } from '../enums/notification-status.enum';

@Injectable()
export class NotificationCronService {
  private readonly logger = new Logger(NotificationCronService.name);

  private readonly MAX_RETRIES = 3;
  private readonly WORKER_BATCH = 100;

  constructor(
    @InjectRepository(NotificationEntity)
    private notificationRepository: Repository<NotificationEntity>,

    private dispatcherService: NotificationDispatcherService,
    private statusService: NotificationStatusService,
  ) {}
  @Cron(CronExpression.EVERY_5_MINUTES)
  async processPendingNotifications() {
    const pending = await this.notificationRepository.find({
      where: {
        status: NotificationStatus.PENDING,
      },
      order: { created_at: 'ASC' },
      take: this.WORKER_BATCH,
    });

    for (const notification of pending) {
      try {
        await this.dispatcherService.dispatchNotification(notification);

        await this.statusService.updateStatus(
          notification.notification_id,
          NotificationStatus.SENT,
        );
      } catch (error) {
        notification.retry_count += 1;

        if (notification.retry_count >= this.MAX_RETRIES) {
          notification.status = NotificationStatus.FAILED;
        }

        await this.notificationRepository.save(notification);
      }
    }
  }
}
