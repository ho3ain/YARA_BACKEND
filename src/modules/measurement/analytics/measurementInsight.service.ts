import { Injectable } from '@nestjs/common';

@Injectable()
export class MeasurementInsightService {
  generateBPInsight(sysTrend: number[], diaTrend: number[]) {
    const last = sysTrend[sysTrend.length - 1];

    const first = sysTrend[0];

    if (last > first + 15) return 'Blood pressure trend increasing';

    if (last < first - 15) return 'Blood pressure improving';

    return 'Blood pressure stable';
  }

  generateWeightInsight(values: number[]) {
    const last = values[values.length - 1];

    const prev = values[0];

    const diff = last - prev;

    if (diff > 3) return 'Rapid weight gain detected';

    if (diff < -3) return 'Significant weight loss detected';

    return 'Weight stable';
  }
}
