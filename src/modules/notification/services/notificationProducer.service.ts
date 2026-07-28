import { Injectable } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';

import {
  NOTIFICATION_QUEUE,
  NotificationJobs,
} from '../queues/notification.queue';

@Injectable()
export class NotificationProducerService {
  constructor(
    @InjectQueue(NOTIFICATION_QUEUE)
    private notificationQueue: Queue,
  ) {}

  async enqueue(notificationId: string, delayMs = 0) {
    await this.notificationQueue.add(
      NotificationJobs.SEND_NOTIFICATION,
      { notificationId },
      {
        delay: delayMs,

        attempts: 5,

        backoff: {
          type: 'exponential',
          delay: 5000,
        },

        removeOnComplete: true,
        removeOnFail: false,
      },
    );
  }
}
