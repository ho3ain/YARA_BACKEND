// src/modules/reminder-core/services/deadLetterQueue.service.ts
import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, FindOptionsWhere } from 'typeorm';
import { Cron } from '@nestjs/schedule';
import { CRON_SCHEDULES } from '../../../common/scheduler/cron-schedules';
import {
  SchedulerFailureReporter,
  runGuardedCron,
} from '../../../common/scheduler/scheduler-failure';

import { Reminder } from '../../../entities/reminder/reminder.entity';
// Make sure this import correctly brings in ReminderExecutionStatus
import {
  ReminderExecution,
  ReminderExecutionStatus,
} from '../../../entities/reminder/reminder-execution.entity';

@Injectable()
export class DeadLetterQueueService {
  private readonly cronFailures = new SchedulerFailureReporter(
    new Logger(DeadLetterQueueService.name),
  );

  private readonly logger = new Logger(DeadLetterQueueService.name);

  constructor(
    @InjectRepository(Reminder)
    private reminderRepo: Repository<Reminder>,

    @InjectRepository(ReminderExecution)
    private executionRepo: Repository<ReminderExecution>,
  ) {}

  @Cron(CRON_SCHEDULES.deadLetterQueue) // Run once an hour
  async processDeadLetterQueueCron(): Promise<void> {
    return runGuardedCron<void>(
      this.cronFailures,
      'dead-letter-queue',
      undefined,
      () => this.processDeadLetterQueue(),
    );
  }

  async processDeadLetterQueue() {
    this.logger.log('Processing Dead Letter Queue...');

    // Now, FindOptionsWhere should correctly understand ReminderExecutionStatus
    const whereClause: FindOptionsWhere<ReminderExecution> = {
      status: ReminderExecutionStatus.DEAD_LETTERED,
    };

    const deadLetteredExecutions = await this.executionRepo.find({
      where: whereClause,
      order: { triggered_at: 'ASC' },
    });

    if (deadLetteredExecutions.length === 0) {
      this.logger.log('Dead Letter Queue is empty.');
      return;
    }

    this.logger.log(
      `Found ${deadLetteredExecutions.length} items in Dead Letter Queue.`,
    );

    for (const execution of deadLetteredExecutions) {
      try {
        const reminder = await this.reminderRepo.findOneBy({
          reminder_id: execution.reminder_id,
        });

        if (!reminder) {
          this.logger.warn(
            `Reminder not found for DLQ item ID: ${execution.execution_id}. Skipping.`,
          );
          continue;
        }

        this.logger.error(
          `Reminder ID: ${reminder.reminder_id} is in Dead Letter Queue due to permanent failure. ` +
            `Execution ID: ${execution.execution_id}, Error: ${execution.error_message}`,
        );
      } catch (error) {
        this.logger.error(
          `Error processing DLQ item ID ${execution.execution_id}: ${error.message}`,
          error.stack,
        );
      }
    }
  }

  async sendToDeadLetterQueue(
    execution: ReminderExecution,
    error: Error | any,
  ) {
    this.logger.error(
      `Moving execution ID ${execution.execution_id} to Dead Letter Queue. Error: ${error.message}`,
      error.stack,
    );

    // Use the enum directly here as well
    execution.status = ReminderExecutionStatus.DEAD_LETTERED;
    execution.error_message = error.message;

    try {
      await this.executionRepo.save(execution);
      this.logger.log(
        `Execution ${execution.execution_id} successfully moved to DLQ.`,
      );
    } catch (saveError) {
      this.logger.error(
        `Failed to save execution ${execution.execution_id} to DLQ: ${saveError.message}`,
        saveError.stack,
      );
    }
  }
}
