import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { ActivityLog } from '../../../entities/activity/activity-log.entity';

@Injectable()
export class ActivityStatsService {
  constructor(
    @InjectRepository(ActivityLog)
    private logRepo: Repository<ActivityLog>,
  ) {}

  async getCompletionCount(planId: string) {
    return this.logRepo.count({
      where: { activity_plan_id: planId },
    });
  }
}
