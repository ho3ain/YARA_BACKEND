import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, DataSource } from 'typeorm';

import { ActivityPlan } from '../../../entities/activity/activity-plan.entity';
import { ActivityReminderLink } from '../../../entities/activity/activity-reminder-link.entity';

import { CreateActivityPlanDto } from '../dto/createActivityPlan.dto';
import { ActivityFrequencyType } from '../enums/activity-frequency-type.enum';

import { ReminderCoreService } from '../../reminder-core/services/reminderCore.service';
import { CreateReminderDto } from '../../reminder-core/dto/create-reminder.dto';

@Injectable()
export class ActivityPlanService {
  constructor(
    @InjectRepository(ActivityPlan)
    private planRepo: Repository<ActivityPlan>,

    @InjectRepository(ActivityReminderLink)
    private reminderLinkRepo: Repository<ActivityReminderLink>,

    private reminderCore: ReminderCoreService,
    private dataSource: DataSource,
  ) {}

  async createPlan(dto: CreateActivityPlanDto) {
    return this.dataSource.transaction(async (manager) => {
      const plan = manager.create(ActivityPlan, {
        user_id: dto.user_id,
        profile_id: dto.profile_id,
        template_id: dto.template_id ?? null,
        custom_name: dto.custom_name ?? null,
        frequency_type: dto.frequency_type,
        frequency_config: dto.frequency_config ?? null,
        active: true,
      });

      const savedPlan = await manager.save(plan);

      const reminderIds = await this.generateReminders(savedPlan);

      const links: ActivityReminderLink[] = [];

      for (const reminderId of reminderIds) {
        links.push(
          manager.create(ActivityReminderLink, {
            activity_plan_id: savedPlan.id,
            reminder_id: reminderId,
          }),
        );
      }

      if (links.length) {
        await manager.save(ActivityReminderLink, links);
      }

      return savedPlan;
    });
  }

  // اضافه شده برای رفع ارور کنترلر (Property 'getStats' does not exist)
  async getStats(id: string) {
    const plan = await this.planRepo.findOne({ where: { id } });
    if (!plan) return null;

    return {
      plan_id: id,
      active: plan.active,
      frequency: plan.frequency_type,
      // در آینده می‌توانید آمارهای پیچیده‌تر را اینجا اضافه کنید
    };
  }

  private async generateReminders(plan: ActivityPlan): Promise<string[]> {
    if (plan.frequency_type === ActivityFrequencyType.AS_NEEDED) {
      return [];
    }

    const config = plan.frequency_config || {};
    const reminderIds: string[] = [];

    switch (plan.frequency_type) {
      case ActivityFrequencyType.DAILY:
        for (const time of config.reminder_times || []) {
          const reminderId = await this.createReminder(
            {
              type: 'daily',
              time,
            },
            plan,
          );
          reminderIds.push(reminderId);
        }
        break;

      case ActivityFrequencyType.WEEKLY_DAYS:
        for (const day of config.days_of_week || []) {
          for (const time of config.reminder_times || []) {
            const reminderId = await this.createReminder(
              {
                type: 'weekly',
                day,
                time,
              },
              plan,
            );
            reminderIds.push(reminderId);
          }
        }
        break;

      case ActivityFrequencyType.EVERY_X_DAYS:
        const intervalReminderId = await this.createReminder(
          {
            type: 'interval',
            interval_days: config.interval_days,
            time: config.reminder_times?.[0],
          },
          plan,
        );
        reminderIds.push(intervalReminderId);
        break;

      case ActivityFrequencyType.X_TIMES_PER_DAY:
        const times = config.times_per_day || 1;
        for (let i = 0; i < times; i++) {
          const reminderId = await this.createReminder(
            {
              type: 'distributed_daily',
              index: i,
              total: times,
            },
            plan,
          );
          reminderIds.push(reminderId);
        }
        break;
    }

    return reminderIds;
  }

  private async createReminder(
    payload: any,
    plan: ActivityPlan,
  ): Promise<string> {
    // اصلاح شده بر اساس DTO جدید شما (بدون profile_id)
    const dto: CreateReminderDto = {
      user_id: plan.user_id,
      entity_type: 'activity_plan',
      entity_id: plan.id,
      schedule_config: payload,
      timezone: 'UTC',
    };

    const reminder = await this.reminderCore.createReminder(dto);

    return reminder.reminder_id;
  }
}
