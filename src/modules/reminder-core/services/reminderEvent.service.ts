import { Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { ReminderOccurrence } from '../../../entities/reminder/reminder-occurrence.entity';
import { Reminder } from '../../../entities/reminder/reminder.entity';
import {
  REMINDER_DUE_EVENT,
  REMINDER_EVENT_VERSION,
  ReminderEventPayloadV1,
} from '../contracts/reminder-event.contract';

@Injectable()
export class ReminderEventService {
  constructor(private readonly eventEmitter: EventEmitter2) {}

  async emitReminder(reminder: Reminder, occurrence: ReminderOccurrence) {
    const occurredAt = new Date();
    const actorUserId = reminder.created_by_user_id ?? reminder.user_id ?? null;
    const payload: ReminderEventPayloadV1 = {
      version: REMINDER_EVENT_VERSION,
      event_type: REMINDER_DUE_EVENT,
      source: 'reminder-core',
      occurred_at: occurredAt,
      subject: { patient_id: occurrence.patient_id },
      actor: { user_id: actorUserId },
      reminder: {
        reminder_id: reminder.reminder_id,
        entity_type: reminder.entity_type,
        entity_id: reminder.entity_id,
        critical_reminder_enabled:
          reminder.metadata?.critical_reminder_enabled === true,
      },
      occurrence: {
        occurrence_id: occurrence.occurrence_id,
        due_at: occurrence.due_at,
      },
      reminderId: reminder.reminder_id,
      entityId: reminder.entity_id,
      userId: actorUserId,
      triggeredAt: occurredAt,
    };

    await this.eventEmitter.emitAsync(
      `reminder.trigger.${reminder.entity_type}`,
      payload,
    );
    return payload;
  }
}
