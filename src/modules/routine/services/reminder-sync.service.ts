import { Injectable, Logger } from '@nestjs/common';
import { ReminderCoreService } from '../../reminder-core/services/reminderCore.service';
import { CreateReminderDto } from '../../reminder-core/dto/create-reminder.dto';

@Injectable()
export class ReminderSyncService {
  private readonly logger = new Logger(ReminderSyncService.name);

  constructor(private readonly reminderCore: ReminderCoreService) {}

  async syncRoutineItemReminder(item: any) {
    const existing = await this.reminderCore.findActiveReminder(
      'routine_item',
      item.id,
    );

    if (existing) {
      this.logger.debug(`Reminder already exists for routine item ${item.id}`);
      return existing;
    }

    const dto: CreateReminderDto = {
      user_id: item.owner_user_id,

      entity_type: 'routine_item',

      entity_id: item.id,

      schedule_config: item.schedule_config,

      timezone: item.timezone ?? 'UTC',

      metadata: {
        routine_id: item.routine_id ?? null,
        block_id: item.block_id ?? null,
        item_type: item.item_type ?? null,
      },
    };

    this.logger.debug(`Creating reminder for routine item ${item.id}`);

    return this.reminderCore.createReminder(dto);
  }

  async cancelRoutineItemReminder(itemId: string) {
    return this.reminderCore.cancelReminderByEntity('routine_item', itemId);
  }
}
