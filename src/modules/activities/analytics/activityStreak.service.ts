import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { ActivityDailyStats } from '../../../entities/activity/activity-daily-stats.entity';

@Injectable()
export class ActivityStreakService {
  constructor(
    @InjectRepository(ActivityDailyStats)
    private repo: Repository<ActivityDailyStats>,
  ) {}

  async calculateStreak(planId: string): Promise<number> {
    const stats = await this.repo.find({
      where: { activity_plan_id: planId },
      order: { date: 'DESC' },
    });

    let streak = 0;
    let previousDate: Date | null = null;

    for (const s of stats) {
      if (!s.completed) break;

      const currentDate = new Date(s.date);

      if (!previousDate) {
        streak++;
      } else {
        const diff =
          (previousDate.getTime() - currentDate.getTime()) /
          (1000 * 60 * 60 * 24);

        if (diff === 1) {
          streak++;
        } else {
          break;
        }
      }

      previousDate = currentDate;
    }

    return streak;
  }
}
