import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import {
  NOTIFICATION_QUEUE,
  NotificationJobs,
} from '../queues/notification.queue';
import { NotificationDispatcherService } from '../services/notificationDispatcher.service';
import { Notification } from 'src/entities/notification/notification.entity';

/**
 * Notification Worker (NOT-005).
 *
 * Reads from BullMQ and delegates to the Dispatcher. The Dispatcher
 * itself performs the atomic claim + provider call; this worker is a
 * thin transport adapter.
 *
 * Delivery is not exactly-once: BullMQ jobs can be retried and a worker can
 * crash after the provider has accepted a request but before finalisation.
 * A claim suppresses concurrent processing only while its lease is valid.
 * After lease expiry another worker can call the provider while the original
 * call is still in flight; provider-side deduplication/reconciliation is
 * required before a no-duplicate delivery guarantee can be made.
 */
@Injectable()
@Processor(NOTIFICATION_QUEUE)
export class NotificationWorker extends WorkerHost {
  private readonly logger = new Logger(NotificationWorker.name);

  constructor(
    private dispatcher: NotificationDispatcherService,
    @InjectRepository(Notification)
    private notificationRepo: Repository<Notification>,
  ) {
    super();
  }

  async process(job: Job<any>) {
    if (job.name !== NotificationJobs.SEND_NOTIFICATION) {
      return;
    }

    const { notificationId } = job.data as { notificationId: string };
    const notification = await this.notificationRepo.findOne({
      where: { notification_id: notificationId },
    });

    if (!notification) {
      this.logger.warn(`Notification ${notificationId} not found`);
      return;
    }

    try {
      await this.dispatcher.dispatchNotification(notification);
    } catch (error) {
      this.logger.error(
        `Notification dispatch failed for ${notificationId}: ${(error as Error).message}`,
      );
      throw error;
    }
  }
}
