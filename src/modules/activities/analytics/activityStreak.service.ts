import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ActivityDailyStats } from '../../../entities/activity/activity-daily-stats.entity';
import { ActivityPlan } from '../../../entities/activity/activity-plan.entity';

@Injectable()
export class ActivityStreakService {
  constructor(
    @InjectRepository(ActivityDailyStats)
    private readonly statsRepo: Repository<ActivityDailyStats>,
    @InjectRepository(ActivityPlan)
    private readonly planRepo: Repository<ActivityPlan>,
  ) {}

  async calculateStreak(planId: string) {
    const plan = await this.planRepo.findOne({ where: { id: planId } });
    if (!plan?.active) return 0;
    const stats = await this.statsRepo.find({
      where: { activity_plan_id: planId },
      order: { date: 'DESC' },
    });
    let streak = 0;
    let previous: Date | null = null;
    for (const stat of stats) {
      if (!stat.completed || stat.missed_count > 0) break;
      const current = new Date(`${stat.date}T00:00:00Z`);
      if (previous) {
        const days = (previous.getTime() - current.getTime()) / 86_400_000;
        if (days !== 1) break;
      }
      streak++;
      previous = current;
    }
    return streak;
  }
}
