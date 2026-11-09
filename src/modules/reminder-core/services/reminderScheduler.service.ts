import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { CRON_SCHEDULES } from '../../../common/scheduler/cron-schedules';
import {
  SchedulerFailureReporter,
  runGuardedCron,
} from '../../../common/scheduler/scheduler-failure';

import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Reminder } from '../../../entities/reminder/reminder.entity';
import { ReminderStatus } from '../enums/reminder-status.enum';
import { ReminderCoreService } from './reminderCore.service';
import { ReminderOccurrenceService } from './reminderOccurrence.service';

@Injectable()
export class ReminderSchedulerService {
  private readonly cronFailures = new SchedulerFailureReporter(
    new Logger(ReminderSchedulerService.name),
  );

  private readonly logger = new Logger(ReminderSchedulerService.name);

  constructor(
    @InjectRepository(Reminder)
    private readonly reminderRepo: Repository<Reminder>,
    private readonly reminderCore: ReminderCoreService,
    private readonly occurrences: ReminderOccurrenceService,
  ) {}

  @Cron(CRON_SCHEDULES.reminderDispatch)
  async processDueRemindersCron() {
    return runGuardedCron(
      this.cronFailures,
      'reminder-dispatch',
      { claimed: 0, succeeded: 0, failed: 0, permanentlyCancelled: 0 },
      () => this.processDueReminders(),
    );
  }

  async processDueReminders() {
    const now = new Date();
    const reminders = await this.reminderRepo.find({
      where: { status: ReminderStatus.ACTIVE },
    });

    for (const reminder of reminders) {
      const from = reminder.next_trigger_at ?? reminder.created_at ?? now;
      await this.occurrences.generateRange(
        reminder,
        from < now ? from : now,
        new Date(now.getTime() + 24 * 60 * 60 * 1000),
      );
    }

    const claimed = await this.occurrences.claimDue(50);
    let succeeded = 0;
    let failed = 0;
    let permanentlyCancelled = 0;
    for (const occurrence of claimed) {
      try {
        await this.reminderCore.triggerOccurrence(occurrence);
        succeeded++;
      } catch (error) {
        // A missing reminder cannot normally happen (FK RESTRICT); if it
        // ever does, cancel the occurrence permanently to prevent an
        // infinite claim/retry loop.
        if (error instanceof NotFoundException) {
          permanentlyCancelled++;
          await this.occurrences.cancelOccurrence(
            occurrence.occurrence_id,
            'reminder no longer exists',
          );
          this.logger.error(
            `Reminder occurrence ${occurrence.occurrence_id} (reminder ${occurrence.reminder_id}) permanently cancelled: reminder not found`,
          );
          continue;
        }
        failed++;
        this.logger.error(
          `Reminder occurrence ${occurrence.occurrence_id} (reminder ${occurrence.reminder_id}) dispatch failed`,
          error instanceof Error ? error.stack : String(error),
        );
      }
    }
    return {
      claimed: claimed.length,
      succeeded,
      failed,
      permanentlyCancelled,
    };
  }
}
