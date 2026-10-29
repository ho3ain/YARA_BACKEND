import { Injectable } from '@nestjs/common';
import { SymptomAggregationService } from './symptomAggregation.service';

@Injectable()
export class SymptomTrendService {
  constructor(private readonly aggregationService: SymptomAggregationService) {}

  async getTrend(
    profileId: string,
    symptomId: string,
  ): Promise<'UP' | 'DOWN' | 'STABLE' | 'INSUFFICIENT_DATA'> {
    const now = new Date();

    const mid = new Date();
    mid.setDate(now.getDate() - 7);

    const start = new Date();
    start.setDate(now.getDate() - 14);

    const firstWeek = await this.aggregationService.getSymptomAverage(
      profileId,
      symptomId,
      start,
      mid,
    );

    const secondWeek = await this.aggregationService.getSymptomAverage(
      profileId,
      symptomId,
      mid,
      now,
    );

    if (firstWeek === null || secondWeek === null) {
      return 'INSUFFICIENT_DATA';
    }

    const diff = secondWeek - firstWeek;

    if (diff > 1) return 'UP';
    if (diff < -1) return 'DOWN';
    return 'STABLE';
  }
}
