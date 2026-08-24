import { Injectable, Logger } from '@nestjs/common';
import { ReminderCoreService } from '../../reminder-core/services/reminderCore.service';
import { CreateReminderDto } from '../../reminder-core/dto/create-reminder.dto';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { Patient } from '../../../entities/user-profiles/patient.entity';

/**
 * Routine Reminder Sync (ROU-004).
 *
 * Routine scheduling delegates to the canonical Reminder Core. A
 * Routine that becomes ACTIVE creates Reminders via
 * `ReminderCoreService.createForActor`; cancellation uses
 * `cancelForActor`.
 *
 * The Reminder entity receives:
 *   - patient_id (Subject)
 *   - created_by_user_id (Actor)
 *   - entity_type = 'routine_item'
 *   - entity_id = RoutineItem.id
 *   - schedule_config = the canonical schedule contract (REM-004)
 *
 * The Routine domain does NOT maintain a parallel scheduler.
 */
@Injectable()
export class ReminderSyncService {
  private readonly logger = new Logger(ReminderSyncService.name);

  constructor(private readonly reminderCore: ReminderCoreService) {}

  /**
   * Create (or no-op if exists) the canonical Reminder for a
   * RoutineItem. ROU-004: schedule is delegated to Reminder Core.
   */
  async syncRoutineItemReminder(
    actor: AuthenticatedUser,
    patient: Patient,
    item: {
      id: string;
      owner_user_id: string;
      routine_id?: string;
      block_id?: string;
      item_type?: string;
      schedule_config: Record<string, unknown>;
      timezone?: string;
    },
  ) {
    const existing = await this.reminderCore.findActiveReminder(
      'routine_item',
      item.id,
    );
    if (existing) {
      this.logger.debug(
        `Reminder already exists for routine item ${item.id}`,
      );
      return existing;
    }

    const dto: CreateReminderDto = {
      patient_id: patient.patient_id,
      created_by_user_id: actor.user_id,
      entity_type: 'routine_item',
      entity_id: item.id,
      schedule_config: item.schedule_config,
      timezone: item.timezone ?? patient.timezone ?? 'UTC',
      metadata: {
        routine_id: item.routine_id ?? null,
        block_id: item.block_id ?? null,
        item_type: item.item_type ?? null,
      },
    };

    return this.reminderCore.createForActor(actor, dto);
  }

  /**
   * Cancel the canonical Reminder for a RoutineItem.
   * `actor` is the user performing the cancel.
   */
  async cancelRoutineItemReminder(
    actor: AuthenticatedUser,
    itemId: string,
  ) {
    const existing = await this.reminderCore.findActiveReminder(
      'routine_item',
      itemId,
    );
    if (!existing) return null;
    return this.reminderCore.cancelForActor(actor, existing.reminder_id);
  }
}
