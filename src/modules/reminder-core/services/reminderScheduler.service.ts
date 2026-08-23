import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Reminder } from '../../../entities/reminder/reminder.entity';
import { ReminderStatus } from '../enums/reminder-status.enum';
import { ReminderCoreService } from './reminderCore.service';
import { ReminderOccurrenceService } from './reminderOccurrence.service';

@Injectable()
export class ReminderSchedulerService {
  private readonly logger = new Logger(ReminderSchedulerService.name);

  constructor(
    @InjectRepository(Reminder)
    private readonly reminderRepo: Repository<Reminder>,
    private readonly reminderCore: ReminderCoreService,
    private readonly occurrences: ReminderOccurrenceService,
  ) {}

  @Cron(CronExpression.EVERY_MINUTE)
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
    for (const occurrence of claimed) {
      try {
        await this.reminderCore.triggerOccurrence(occurrence);
        succeeded++;
      } catch (error) {
        failed++;
        this.logger.error(
          `Reminder occurrence ${occurrence.occurrence_id} dispatch failed`,
          error instanceof Error ? error.stack : String(error),
        );
      }
    }
    return { claimed: claimed.length, succeeded, failed };
  }
}
