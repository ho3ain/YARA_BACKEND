import { Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';

@Injectable()
export class ReminderEventService {
  constructor(private eventEmitter: EventEmitter2) {}

  emitReminder(reminder: any) {
    const eventName = `reminder.trigger.${reminder.entity_type}`;

    this.eventEmitter.emit(eventName, {
      reminderId: reminder.reminder_id,
      entityId: reminder.entity_id,
      userId: reminder.user_id,
      triggeredAt: new Date(),
    });
  }
}
