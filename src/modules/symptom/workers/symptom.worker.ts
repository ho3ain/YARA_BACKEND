import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';

import { SymptomAggregationService } from '../analytics/symptomAggregation.service';
import { SymptomInsightService } from '../analytics/symptomInsight.service';
import { SymptomJobType } from '../queues/symptom.queue';

@Processor('symptom-analytics')
export class SymptomWorker extends WorkerHost {
  constructor(
    private readonly aggregationService: SymptomAggregationService,
    private readonly insightService: SymptomInsightService,
  ) {
    super();
  }

  async process(job: Job<any>) {
    switch (job.name) {
      case SymptomJobType.LOG_CREATED:
        await this.handleLogCreated(job.data);
        break;

      case SymptomJobType.AGGREGATE:
        await this.handleAggregation(job.data);
        break;

      case SymptomJobType.GENERATE_INSIGHT:
        await this.handleInsight(job.data);
        break;

      default:
        break;
    }
  }

  async handleLogCreated(data: any) {
    const end = new Date();
    const start = new Date();
    start.setDate(end.getDate() - 7);
    await this.aggregationService.getAggregationByDateRange(
      data.profileId,
      start,
      end,
    );
  }

  async handleAggregation(data: any) {
    const end = new Date();
    const start = new Date();
    start.setDate(end.getDate() - 7);
    await this.aggregationService.getAggregationByDateRange(
      data.profileId,
      start,
      end,
    );
  }

  async handleInsight(data: any) {
    await this.insightService.generateInsight(data.profileId, data.symptomId);
  }
}
