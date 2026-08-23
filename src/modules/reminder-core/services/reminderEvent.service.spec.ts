import { EventEmitter2 } from '@nestjs/event-emitter';
import { ReminderOccurrence } from '../../../entities/reminder/reminder-occurrence.entity';
import { Reminder } from '../../../entities/reminder/reminder.entity';
import {
  REMINDER_DUE_EVENT,
  REMINDER_EVENT_VERSION,
} from '../contracts/reminder-event.contract';
import { ReminderEventService } from './reminderEvent.service';

describe('ReminderEventService canonical payload', () => {
  it('emits subject, actor, type and version while preserving legacy fields', async () => {
    const emitAsync = jest.fn().mockResolvedValue([]);
    const service = new ReminderEventService({
      emitAsync,
    } as unknown as EventEmitter2);
    const reminder = {
      reminder_id: 'r1',
      patient_id: 'p1',
      created_by_user_id: 'u1',
      user_id: null,
      entity_type: 'medication',
      entity_id: '11111111-1111-4111-8111-111111111111',
    } as Reminder;
    const occurrence = {
      occurrence_id: 'o1',
      patient_id: 'p1',
      due_at: new Date('2026-08-23T08:00:00Z'),
    } as ReminderOccurrence;

    const payload = await service.emitReminder(reminder, occurrence);
    expect(payload).toEqual(
      expect.objectContaining({
        version: REMINDER_EVENT_VERSION,
        event_type: REMINDER_DUE_EVENT,
        subject: { patient_id: 'p1' },
        actor: { user_id: 'u1' },
        reminderId: 'r1',
        entityId: reminder.entity_id,
        userId: 'u1',
      }),
    );
    expect(emitAsync).toHaveBeenCalledWith(
      'reminder.trigger.medication',
      payload,
    );
  });
});
