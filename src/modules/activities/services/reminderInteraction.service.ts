import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { ReminderInteraction } from '../../../entities/activity/reminder-interaction.entity';

@Injectable()
export class ReminderInteractionService {
  constructor(
    @InjectRepository(ReminderInteraction)
    private interactionRepo: Repository<ReminderInteraction>,
  ) {}

  async recordExecution(data: {
    reminder_id: string;
    activity_plan_id: string;
    profile_id: string;
    scheduled_at: Date;
  }) {
    const interaction = new ReminderInteraction();

    interaction.reminder_id = data.reminder_id;
    interaction.activity_plan_id = data.activity_plan_id;
    interaction.profile_id = data.profile_id;
    interaction.scheduled_at = data.scheduled_at;

    // چون در entity nullable نیست
    interaction.responded_at = null;

    interaction.completed = false;
    interaction.ignored = false;

    return this.interactionRepo.save(interaction);
  }

  async recordResponse(
    reminder_id: string,
    responded_at: Date,
    completed: boolean,
  ) {
    const interaction = await this.interactionRepo.findOne({
      where: { reminder_id },
      order: { scheduled_at: 'DESC' },
    });

    if (!interaction) return;

    interaction.responded_at = responded_at;
    interaction.completed = completed;
    interaction.ignored = !completed;

    return this.interactionRepo.save(interaction);
  }
}
