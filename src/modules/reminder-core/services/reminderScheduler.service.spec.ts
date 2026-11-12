import { NotFoundException } from '@nestjs/common';
import { Repository } from 'typeorm';
import { Reminder } from '../../../entities/reminder/reminder.entity';
import { ReminderOccurrence } from '../../../entities/reminder/reminder-occurrence.entity';
import { ReminderStatus } from '../enums/reminder-status.enum';
import { ReminderCoreService } from './reminderCore.service';
import { ReminderOccurrenceService } from './reminderOccurrence.service';
import { ReminderSchedulerService } from './reminderScheduler.service';

const makeOccurrence = (id: string, reminderId: string) =>
  ({
    occurrence_id: id,
    reminder_id: reminderId,
    patient_id: 'p1',
    due_at: new Date(),
    status: 'due',
  }) as unknown as ReminderOccurrence;

describe('ReminderSchedulerService', () => {
  function setup(triggerImpl?: (o: ReminderOccurrence) => Promise<unknown>) {
    const reminderRepo = {
      find: jest.fn().mockResolvedValue([
        {
          reminder_id: 'r1',
          status: ReminderStatus.ACTIVE,
          next_trigger_at: null,
          created_at: new Date(),
        },
      ]),
    };
    const occurrences = {
      generateRange: jest.fn().mockResolvedValue(0),
      claimDue: jest
        .fn()
        .mockResolvedValue([
          makeOccurrence('o1', 'r1'),
          makeOccurrence('o2', 'r1'),
        ]),
      cancelOccurrence: jest.fn().mockResolvedValue(undefined),
    };
    const reminderCore = {
      triggerOccurrence: jest
        .fn()
        .mockImplementation(triggerImpl ?? (async () => ({}))),
    };
    const service = new ReminderSchedulerService(
      reminderRepo as unknown as Repository<Reminder>,
      reminderCore as unknown as ReminderCoreService,
      occurrences as unknown as ReminderOccurrenceService,
    );
    return { reminderRepo, occurrences, reminderCore, service };
  }

  it('21. processes due occurrences and reports counts', async () => {
    const { service, reminderCore, occurrences } = setup();
    const result = await service.processDueReminders();

    expect(occurrences.claimDue).toHaveBeenCalledWith(50);
    expect(reminderCore.triggerOccurrence).toHaveBeenCalledTimes(2);
    expect(result).toEqual({
      claimed: 2,
      succeeded: 2,
      failed: 0,
      permanentlyCancelled: 0,
    });
    // Horizon extension runs for active reminders
    expect(occurrences.generateRange).toHaveBeenCalled();
  });

  it('20. a missing reminder is cancelled permanently (no infinite retry loop)', async () => {
    const calls: string[] = [];
    const { service, reminderCore, occurrences } = setup(async (o) => {
      calls.push(o.occurrence_id);
      if (o.occurrence_id === 'o1') {
        throw new NotFoundException('Reminder not found');
      }
    });
    const result = await service.processDueReminders();

    // The loop continues to the next occurrence after a permanent failure
    expect(calls).toEqual(['o1', 'o2']);
    expect(occurrences.cancelOccurrence).toHaveBeenCalledWith(
      'o1',
      'reminder no longer exists',
    );
    expect(result).toEqual({
      claimed: 2,
      succeeded: 1,
      failed: 0,
      permanentlyCancelled: 1,
    });
  });

  it('transient failures are counted and the claim is releasable (retry later)', async () => {
    const { service, occurrences } = setup(async () => {
      throw new Error('push provider down');
    });
    const result = await service.processDueReminders();
    expect(result).toEqual({
      claimed: 2,
      succeeded: 0,
      failed: 2,
      permanentlyCancelled: 0,
    });
    // Not permanently cancelled -> eligible again after the 5-minute claim window
    expect(occurrences.cancelOccurrence).not.toHaveBeenCalled();
  });
});
