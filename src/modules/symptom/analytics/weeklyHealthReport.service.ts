import { Injectable } from '@nestjs/common';
import { SymptomAggregationService } from './symptomAggregation.service';

@Injectable()
export class WeeklyHealthReportService {
  constructor(private readonly aggregationService: SymptomAggregationService) {}

  async generate(profileId: string) {
    const end = new Date();
    const start = new Date();
    start.setDate(end.getDate() - 7);

    const data = await this.aggregationService.getAggregationByDateRange(
      profileId,
      start,
      end,
    );

    return {
      summary: `You logged ${data.length} entries this week.`,
      entries: data,
    };
  }
}
