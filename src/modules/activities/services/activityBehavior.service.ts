// src/modules/activity/services/activityBehavior.service.ts

import { Injectable } from '@nestjs/common';
import { ActivityBehaviorScore } from '../interfaces/activity-behavior-score.interface';

@Injectable()
export class ActivityBehaviorService {
  calculateScore(
    completedDays: number,
    totalDays: number,
    streak: number,
  ): ActivityBehaviorScore {
    const adherenceRate = totalDays === 0 ? 0 : completedDays / totalDays;

    const consistencyScore = Math.min(1, streak / 14);

    const overallScore = adherenceRate * 0.6 + consistencyScore * 0.4;

    return {
      adherenceRate,
      streak,
      consistencyScore,
      overallScore,
    };
  }

  generateInsight(score: ActivityBehaviorScore): string {
    if (score.overallScore > 0.85) {
      return 'Outstanding consistency. You’re building a strong habit.';
    }

    if (score.overallScore > 0.65) {
      return 'Good momentum. Try to avoid skipped days.';
    }

    if (score.streak >= 5) {
      return 'Nice streak! Let’s extend it.';
    }

    return 'Small consistent actions create lasting habits.';
  }
}
