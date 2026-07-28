import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, DataSource } from 'typeorm';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';

import { ActivityLog } from '../../../entities/activity/activity-log.entity';
import { ReminderInteraction } from '../../../entities/activity/reminder-interaction.entity';

import { LogActivityDto } from '../dto/logActivity.dto';

@Injectable()
export class ActivityLogService {
  constructor(
    @InjectRepository(ActivityLog)
    private logRepo: Repository<ActivityLog>,

    @InjectRepository(ReminderInteraction)
    private interactionRepo: Repository<ReminderInteraction>,

    private dataSource: DataSource,

    @InjectQueue('activity-processing')
    private activityQueue: Queue,
  ) {}

  async logActivity(dto: LogActivityDto) {
    return this.dataSource.transaction(async (manager) => {
      const log = manager.create(ActivityLog, {
        activity_plan_id: dto.activity_plan_id,
        profile_id: dto.profile_id,
        value: dto.value ?? null,
        unit: dto.unit ?? null,
      });

      const saved = await manager.save(log);

      // فقط آخرین interaction باز را کامل کن
      const lastInteraction = await manager.findOne(ReminderInteraction, {
        where: {
          activity_plan_id: dto.activity_plan_id,
          profile_id: dto.profile_id,
          completed: false,
        },
        order: { scheduled_at: 'DESC' },
      });

      if (lastInteraction) {
        lastInteraction.completed = true;
        lastInteraction.responded_at = new Date();
        await manager.save(lastInteraction);
      }

      await this.activityQueue.add('activity-log-created', {
        activity_plan_id: saved.activity_plan_id,
        profile_id: saved.profile_id,
        date: new Date().toISOString().split('T')[0],
      });

      return saved;
    });
  }
}
