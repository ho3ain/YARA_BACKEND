import { Injectable } from '@nestjs/common';

@Injectable()
export class ActivityInsightService {
  generateCompletionRate(totalDays: number, completedDays: number) {
    if (totalDays === 0) return 0;

    return (completedDays / totalDays) * 100;
  }

  generateInsight(rate: number): string {
    if (rate > 80) {
      return 'Excellent adherence';
    }

    if (rate > 50) {
      return 'Good progress';
    }

    return 'Needs improvement';
  }
}
