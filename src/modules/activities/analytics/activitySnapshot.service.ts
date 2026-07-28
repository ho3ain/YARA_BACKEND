import { Injectable } from '@nestjs/common';

import { ActivityAnalyticsService } from './activityAnalytics.service';
import { ActivityStreakService } from './activityStreak.service';
import { ActivityBehaviorService } from '../services/activityBehavior.service';

@Injectable()
export class ActivitySnapshotService {
  constructor(
    private analytics: ActivityAnalyticsService,
    private streak: ActivityStreakService,
    private behavior: ActivityBehaviorService,
  ) {}

  async getSnapshot(planId: string) {
    const weekly = await this.analytics.getWeeklyStats(planId);

    const streak = await this.streak.calculateStreak(planId);

    const score = this.behavior.calculateScore(weekly.completedDays, 7, streak);

    const insight = this.behavior.generateInsight(score);

    return {
      weeklyStats: weekly,
      streak,
      score,
      insight,
    };
  }
}
