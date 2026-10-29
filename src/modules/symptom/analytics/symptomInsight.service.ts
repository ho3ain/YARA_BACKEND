import { Injectable } from '@nestjs/common';
import { SymptomTrendService } from './symptomTrend.service';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Symptom } from '../../../entities/symptom/symptom.entity';

@Injectable()
export class SymptomInsightService {
  constructor(
    private readonly trendService: SymptomTrendService,

    @InjectRepository(Symptom)
    private readonly symptomRepo: Repository<Symptom>,
  ) {}

  async generateInsight(profileId: string, symptomId: string) {
    const trend = await this.trendService.getTrend(profileId, symptomId);

    const symptom = await this.symptomRepo.findOne({
      where: { id: symptomId },
    });

    if (!symptom || trend === 'INSUFFICIENT_DATA') return null;

    switch (trend) {
      case 'UP':
        return `${symptom.name} has increased compared to last week. Consider reviewing your routine.`;

      case 'DOWN':
        return `${symptom.name} has improved compared to last week. Keep up the good work.`;

      default:
        return `${symptom.name} is stable compared to last week.`;
    }
  }
}
