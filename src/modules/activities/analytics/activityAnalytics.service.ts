import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, Between } from 'typeorm';

import { ActivityDailyStats } from '../../../entities/activity/activity-daily-stats.entity';

@Injectable()
export class ActivityAnalyticsService {
  constructor(
    @InjectRepository(ActivityDailyStats)
    private statsRepo: Repository<ActivityDailyStats>,
  ) {}

  async getWeeklyStats(planId: string) {
    const end = new Date();
    const start = new Date();
    start.setDate(end.getDate() - 7);

    const stats = await this.statsRepo.find({
      where: {
        activity_plan_id: planId,
        date: Between(
          start.toISOString().split('T')[0],
          end.toISOString().split('T')[0],
        ),
      },
      order: { date: 'ASC' },
    });

    const total = stats.reduce((sum, s) => sum + Number(s.total_value || 0), 0);

    const completedDays = stats.filter((s) => s.completed).length;

    return {
      totalValue: total,
      completedDays,
      completionRate: stats.length === 0 ? 0 : completedDays / stats.length,
      stats,
    };
  }
}
