import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { ActivityDailyStats } from '../../../entities/activity/activity-daily-stats.entity';
import { ActivityLog } from '../../../entities/activity/activity-log.entity';

@Injectable()
export class ActivityAggregationService {
  constructor(
    @InjectRepository(ActivityDailyStats)
    private statsRepo: Repository<ActivityDailyStats>,

    @InjectRepository(ActivityLog)
    private logRepo: Repository<ActivityLog>,
  ) {}

  async aggregate(planId: string, date: string) {
    const start = new Date(`${date}T00:00:00`);
    const end = new Date(`${date}T23:59:59`);

    const logs = await this.logRepo
      .createQueryBuilder('log')
      .where('log.activity_plan_id = :planId', { planId })
      .andWhere('log.created_at BETWEEN :start AND :end', { start, end })
      .getMany();

    const total = logs.reduce((sum, log) => sum + Number(log.value || 0), 0);

    let stats = await this.statsRepo.findOne({
      where: { activity_plan_id: planId, date },
    });

    if (!stats) {
      stats = this.statsRepo.create({
        activity_plan_id: planId,
        date,
      });
    }

    stats.total_value = total;
    stats.completion_count = logs.length;
    stats.completed = logs.length > 0;

    return this.statsRepo.save(stats);
  }
}
