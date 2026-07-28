import { Injectable } from '@nestjs/common';
import { SymptomAggregationService } from './symptomAggregation.service';

@Injectable()
export class WeeklyHealthReportService {
  constructor(private readonly aggregationService: SymptomAggregationService) {}

  async generate(profileId: string) {
    const data = await this.aggregationService.getWeeklyAggregation(profileId);

    return {
      summary: `You logged ${data.length} entries this week.`,
      entries: data,
    };
  }
}
