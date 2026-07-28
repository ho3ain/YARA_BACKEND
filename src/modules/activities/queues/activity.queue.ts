import { Injectable } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';

@Injectable()
export class ActivityQueue {
  constructor(
    @InjectQueue('activity-processing')
    private queue: Queue,
  ) {}

  async addActivityLogJob(data: {
    activity_plan_id: string;
    profile_id: string;
    date: string;
  }) {
    await this.queue.add('activity-log-created', data, {
      removeOnComplete: true,
      attempts: 3,
      backoff: {
        type: 'exponential',
        delay: 3000,
      },
    });
  }
}
