import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';

import { ReminderInteractionService } from '../services/reminderInteraction.service';

@Injectable()
export class ActivityReminderListener {
  constructor(
    private readonly interactionService: ReminderInteractionService,
  ) {}

  @OnEvent('reminder.executed')
  async handleReminderExecuted(payload: {
    reminder_id: string;
    entity_id: string;
    profile_id: string;
    scheduled_at: Date;
  }) {
    if (!payload.entity_id) return;

    await this.interactionService.recordExecution({
      reminder_id: payload.reminder_id,
      activity_plan_id: payload.entity_id,
      profile_id: payload.profile_id,
      scheduled_at: payload.scheduled_at,
    });
  }
}
