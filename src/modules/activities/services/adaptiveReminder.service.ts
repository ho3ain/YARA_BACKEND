import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { ReminderInteraction } from '../../../entities/activity/reminder-interaction.entity';
import { ActivityReminderLink } from '../../../entities/activity/activity-reminder-link.entity';

import { ReminderCoreService } from '../../reminder-core/services/reminderCore.service';
import { CreateReminderDto } from '../../reminder-core/dto/create-reminder.dto';

@Injectable()
export class AdaptiveReminderService {
  constructor(
    @InjectRepository(ReminderInteraction)
    private interactionRepo: Repository<ReminderInteraction>,

    @InjectRepository(ActivityReminderLink)
    private linkRepo: Repository<ActivityReminderLink>,

    private reminderCore: ReminderCoreService,
  ) {}

  async analyzeBehavior(planId: string) {
    const history = await this.interactionRepo.find({
      where: { activity_plan_id: planId },
      order: { scheduled_at: 'DESC' },
      take: 20,
    });

    if (history.length < 5) return;

    const delays = history
      .filter((h) => h.responded_at)
      .map(
        (h) => (h.responded_at!.getTime() - h.scheduled_at.getTime()) / 60000,
      );

    if (!delays.length) return;

    const avgDelay = delays.reduce((a, b) => a + b, 0) / delays.length;

    if (avgDelay > 45) {
      await this.adjustReminder(planId, 20);
    }

    if (avgDelay < 5) {
      await this.adjustReminder(planId, -20);
    }
  }

  private async adjustReminder(planId: string, minuteShift: number) {
    const reminder = await this.reminderCore.findActiveReminder(
      'activity_plan',
      planId,
    );

    if (!reminder) return;

    const config: Record<string, unknown> = {
      ...reminder.schedule_config,
    };
    const currentTime =
      typeof config.time === 'string' ? config.time : undefined;

    if (!currentTime) return;

    const date = new Date(`1970-01-01T${currentTime}`);

    date.setMinutes(date.getMinutes() + minuteShift);

    const newTime = date.toTimeString().slice(0, 5);

    const newConfig = {
      ...config,
      time: newTime,
    };

    await this.reminderCore.cancelReminderByEntity('activity_plan', planId);

    const dto: CreateReminderDto = {
      entity_type: 'activity_plan',
      entity_id: planId,
      patient_id: reminder.patient_id ?? undefined,
      created_by_user_id: reminder.created_by_user_id ?? undefined,
      user_id: reminder.user_id ?? undefined,
      schedule_config: newConfig,
      timezone: reminder.timezone,
    };

    await this.reminderCore.createReminder(dto);
  }
}
