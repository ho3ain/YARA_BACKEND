// src/modules/reminder-core/services/retryStrategy.service.ts
import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, FindOptionsWhere } from 'typeorm';

import { Reminder } from '../../../entities/reminder/reminder.entity';
// Make sure this import correctly brings in ReminderExecutionStatus
import {
  ReminderExecution,
  ReminderExecutionStatus,
} from '../../../entities/reminder/reminder-execution.entity';
import { ReminderCoreService } from './reminderCore.service';
import { FailureStateMachineService } from './failureStateMachine.service';
import { DeadLetterQueueService } from './deadLetterQueue.service'; // Assuming this is injected

@Injectable()
export class RetryStrategyService {
  private readonly logger = new Logger(RetryStrategyService.name);
  private readonly maxRetries = 3; // Should be consistent with FailureStateMachineService

  constructor(
    @InjectRepository(Reminder)
    private reminderRepo: Repository<Reminder>,

    @InjectRepository(ReminderExecution)
    private executionRepo: Repository<ReminderExecution>,

    private reminderCoreService: ReminderCoreService,
    private failureStateMachineService: FailureStateMachineService,
    private deadLetterQueueService: DeadLetterQueueService, // Inject DLQ service
  ) {}

  // Use a more specific cron expression or a recurring interval if needed
  // CronExpression.EVERY_5_MINUTES might be too infrequent for retries
  // Consider '0 * * * * *' for every minute, or a custom string like '*/5 * * * * *' for every 5 minutes.
  @Cron('*/5 * * * * *') // Every 5 minutes
  async handleRetries() {
    this.logger.log('Running retry strategy...');

    const failedExecutions = await this.executionRepo.find({
      // Use the enum here
      where: { status: ReminderExecutionStatus.FAILED },
      order: { triggered_at: 'ASC' },
      take: 100, // Limit the number of executions processed per run
    });

    if (failedExecutions.length === 0) {
      this.logger.log('No failed executions found for retry.');
      return;
    }

    this.logger.log(
      `Found ${failedExecutions.length} failed executions to process.`,
    );

    for (const execution of failedExecutions) {
      try {
        const reminder = await this.reminderRepo.findOneBy({
          reminder_id: execution.reminder_id,
        });

        if (!reminder) {
          this.logger.warn(
            `Reminder not found for failed execution ID: ${execution.execution_id}. Skipping retry.`,
          );
          continue;
        }

        // Check retry count from the reminder entity
        const currentAttempt = reminder.execution_count || 0;

        if (currentAttempt < this.maxRetries) {
          this.logger.log(
            `Retrying execution ${execution.execution_id} for reminder ${reminder.reminder_id} (Attempt ${currentAttempt + 1}/${this.maxRetries}).`,
          );

          // Re-trigger the reminder logic
          // This assumes triggerReminder handles the state updates correctly
          // Alternatively, you might want a specific retry method
          await this.reminderCoreService.triggerReminder(reminder); // Ensure triggerReminder can handle re-triggering

          // Update execution status after successful re-trigger attempt
          // Note: The actual success/failure of the retry will be handled by triggerReminder
          // and then caught by the next cycle of this service or FailureStateMachineService.
          // For now, let's just log that a retry was initiated.
          this.logger.log(
            `Retry initiated for execution ${execution.execution_id}.`,
          );
        } else {
          // Max retries reached, move to permanent failure and DLQ
          this.logger.error(
            `Max retries (${this.maxRetries}) reached for reminder ID ${reminder.reminder_id}. Moving to permanent failure and DLQ.`,
          );

          // Update reminder status to permanent failure
          reminder.status = 'failed_permanently'; // Assuming this is a string status for Reminder entity
          await this.reminderRepo.save(reminder);

          // Move execution to Dead Letter Queue
          await this.deadLetterQueueService.sendToDeadLetterQueue(
            execution,
            new Error(`Max retries reached (${this.maxRetries}).`),
          );
        }
      } catch (error) {
        this.logger.error(
          `Error processing retry for execution ID ${execution.execution_id}: ${error.message}`,
          error.stack,
        );
        // Optionally, update execution status to failed again or log more details
        // Make sure not to create infinite loops if saving fails here.
        execution.status = ReminderExecutionStatus.FAILED; // Keep or mark as failed again
        execution.error_message = `Retry processing error: ${error.message}`;
        await this.executionRepo.save(execution);
      }
    }
  }
}
