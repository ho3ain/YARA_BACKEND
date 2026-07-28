import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import {
  NOTIFICATION_QUEUE,
  NotificationJobs,
} from '../queues/notification.queue';

import { NotificationDispatcherService } from '../services/notificationDispatcher.service';
import { NotificationFailureHandlerService } from '../services/notificationFailureHandler.service';

import { Notification } from 'src/entities/notification/notification.entity';

@Processor(NOTIFICATION_QUEUE)
export class NotificationWorker extends WorkerHost {
  constructor(
    private dispatcher: NotificationDispatcherService,
    private failureHandler: NotificationFailureHandlerService,

    @InjectRepository(Notification)
    private notificationRepo: Repository<Notification>,
  ) {
    super();
  }

  async process(job: Job<any>) {
    if (job.name !== NotificationJobs.SEND_NOTIFICATION) return;

    const { notificationId } = job.data;

    const notification = await this.notificationRepo.findOne({
      where: { notification_id: notificationId },
    });

    if (!notification) return;

    try {
      await this.dispatcher.dispatchNotification(notification);
    } catch (error) {
      console.error('Notification dispatch failed', error);

      notification.retry_count = (notification.retry_count || 0) + 1;
      await this.notificationRepo.save(notification);

      await this.failureHandler.handleFailure(notification);

      throw error; // let BullMQ handle retry
    }
  }
}
