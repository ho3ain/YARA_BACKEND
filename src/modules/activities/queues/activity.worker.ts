import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';

import { ActivityAggregationService } from '../analytics/activityAggregation.service';
import { AdaptiveReminderService } from '../services/adaptiveReminder.service';

@Processor('activity-processing')
export class ActivityWorker extends WorkerHost {
  constructor(
    private readonly aggregationService: ActivityAggregationService,
    private readonly adaptiveReminderService: AdaptiveReminderService,
  ) {
    super();
  }

  async process(job: Job<any>) {
    switch (job.name) {
      /**
       * ✅ When a log is created
       * - run aggregation
       * - analyze behavior
       */
      case 'activity-log-created': {
        const { activity_plan_id, date } = job.data;

        if (activity_plan_id && date) {
          await this.aggregationService.aggregate(activity_plan_id, date);
        }

        if (activity_plan_id) {
          await this.adaptiveReminderService.analyzeBehavior(activity_plan_id);
        }

        break;
      }

      /**
       * ✅ After processing completed
       * (kept for future extensibility)
       */
      case 'activity-log-processed': {
        const { planId, date } = job.data;

        if (planId && date) {
          await this.aggregationService.aggregate(planId, date);
        }

        break;
      }

      default:
        break;
    }
  }
}
