import { Repository } from 'typeorm';
import { ReminderOccurrence } from '../../../entities/reminder/reminder-occurrence.entity';
import { Reminder } from '../../../entities/reminder/reminder.entity';
import { ReminderStatus } from '../enums/reminder-status.enum';
import { ReminderCoreService } from './reminderCore.service';
import { ReminderOccurrenceService } from './reminderOccurrence.service';
import { ReminderSchedulerService } from './reminderScheduler.service';

const occurrence = {
  occurrence_id: 'o1',
  reminder_id: 'r1',
  patient_id: 'p1',
  due_at: new Date(),
} as ReminderOccurrence;

describe('ReminderSchedulerService concurrency boundary', () => {
  it('dispatches an atomically claimed occurrence only once across racing ticks', async () => {
    const reminderRepo = {
      find: jest.fn().mockResolvedValue([
        {
          reminder_id: 'r1',
          status: ReminderStatus.ACTIVE,
          created_at: new Date(),
        },
      ]),
    };
    const occurrences = {
      generateRange: jest.fn().mockResolvedValue(0),
      claimDue: jest
        .fn()
        .mockResolvedValueOnce([occurrence])
        .mockResolvedValueOnce([]),
    };
    const core = { triggerOccurrence: jest.fn().mockResolvedValue({}) };
    const scheduler = new ReminderSchedulerService(
      reminderRepo as unknown as Repository<Reminder>,
      core as unknown as ReminderCoreService,
      occurrences as unknown as ReminderOccurrenceService,
    );

    const [first, second] = await Promise.all([
      scheduler.processDueReminders(),
      scheduler.processDueReminders(),
    ]);

    expect(first.claimed + second.claimed).toBe(1);
    expect(core.triggerOccurrence).toHaveBeenCalledTimes(1);
  });

  it('retries a failed occurrence on a later recoverable tick', async () => {
    const triggerOccurrence = jest
      .fn()
      .mockRejectedValueOnce(new Error('delivery'))
      .mockResolvedValueOnce({});
    const scheduler = new ReminderSchedulerService(
      {
        find: jest.fn().mockResolvedValue([]),
      } as unknown as Repository<Reminder>,
      { triggerOccurrence } as unknown as ReminderCoreService,
      {
        claimDue: jest.fn().mockResolvedValue([occurrence]),
      } as unknown as ReminderOccurrenceService,
    );

    await expect(scheduler.processDueReminders()).resolves.toEqual({
      claimed: 1,
      succeeded: 0,
      failed: 1,
      permanentlyCancelled: 0,
    });
    await expect(scheduler.processDueReminders()).resolves.toEqual({
      claimed: 1,
      succeeded: 1,
      failed: 0,
      permanentlyCancelled: 0,
    });
    expect(triggerOccurrence).toHaveBeenCalledTimes(2);
  });
});
