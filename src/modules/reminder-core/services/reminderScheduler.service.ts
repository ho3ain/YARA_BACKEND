import { Injectable } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { DataSource } from 'typeorm';

import { Reminder } from '../../../entities/reminder/reminder.entity';
import { ReminderCoreService } from './reminderCore.service';
import { ReminderExecutionGuardService } from './reminderExecutionGuard.service';

@Injectable()
export class ReminderSchedulerService {
  constructor(
    private dataSource: DataSource,
    private reminderCore: ReminderCoreService,
    private executionGuard: ReminderExecutionGuardService,
  ) {}

  @Cron(CronExpression.EVERY_MINUTE)
  async processDueReminders() {
    const queryRunner = this.dataSource.createQueryRunner();

    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      const reminders = await queryRunner.manager
        .createQueryBuilder(Reminder, 'r')
        .setLock('pessimistic_write')
        .setOnLocked('skip_locked')
        .where('r.next_trigger_at <= NOW()')
        .andWhere('r.is_active = true')
        .limit(50)
        .getMany();

      for (const reminder of reminders) {
        const canRun = await this.executionGuard.canExecute(
          reminder.reminder_id,
        );

        if (!canRun) continue;

        await this.reminderCore.triggerReminder(reminder);
      }

      await queryRunner.commitTransaction();
    } catch (err) {
      await queryRunner.rollbackTransaction();
      throw err;
    } finally {
      await queryRunner.release();
    }
  }
}
