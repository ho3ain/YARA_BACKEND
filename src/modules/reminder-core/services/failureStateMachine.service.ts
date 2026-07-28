// src/modules/reminder-core/services/failureStateMachine.service.ts
import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { Reminder } from '../../../entities/reminder/reminder.entity';
import {
  ReminderExecution,
  ReminderExecutionStatus,
} from '../../../entities/reminder/reminder-execution.entity';

// --- FIX: Import ReminderCoreService ---
// Adjust the path if ReminderCoreService is located elsewhere
import { ReminderCoreService } from './reminderCore.service';
// --- END FIX ---

// Assuming ReminderScheduleUtil is defined in '../utils/reminderSchedule.util'
// You MUST adjust this import path to match your project structure.
import { ReminderScheduleUtil } from '../utils/reminderSchedule.util';

// Define ReminderState enum if it's specific to this service or shared (adjust path if needed)
// If Reminder entity uses a different enum or string for its status, adjust accordingly.
enum ReminderState {
  SCHEDULED = 'scheduled',
  PROCESSING = 'processing',
  SUCCESS = 'success',
  FAILED = 'failed',
  CANCELLED = 'cancelled',
  FAILED_PERMANENTLY = 'failed_permanently',
}

@Injectable()
export class FailureStateMachineService {
  private readonly logger = new Logger(FailureStateMachineService.name);
  private readonly maxRetries = 3; // Make sure this is consistent across services

  constructor(
    @InjectRepository(Reminder)
    private reminderRepo: Repository<Reminder>,

    @InjectRepository(ReminderExecution)
    private executionRepo: Repository<ReminderExecution>,

    // --- FIX: Inject ReminderCoreService ---
    private reminderCore: ReminderCoreService,
    // --- END FIX ---
  ) {}

  /**
   * Handles the failure of a reminder execution.
   * Updates the execution status to FAILED and potentially the reminder status.
   * @param reminder The Reminder entity.
   * @param execution The ReminderExecution entity that failed.
   * @param error The error object associated with the failure.
   */
  async handleFailure(
    reminder: Reminder,
    execution: ReminderExecution,
    error: Error,
  ): Promise<void> {
    this.logger.error(
      `Handling failure for reminder ID: ${reminder.reminder_id}. Error: ${error.message}`,
      error.stack,
      'handleFailure',
    );

    // Use the enum for status assignment for the execution
    execution.status = ReminderExecutionStatus.FAILED;
    execution.error_message = error.message;
    await this.executionRepo.save(execution);
    this.logger.debug(
      `Updated execution ${execution.execution_id} to status FAILED.`,
    );

    // Check the reminder's current status before deciding on retry logic
    // IMPORTANT: Ensure reminder.status here is correctly typed or handled.
    // If reminder.status is also an enum, use that enum.
    // The enum 'ReminderState' here is defined locally. Ensure consistency.
    if (
      reminder.status !== ReminderState.PROCESSING &&
      reminder.status !== ReminderState.FAILED
    ) {
      this.logger.warn(
        `Reminder ${reminder.reminder_id} is not in expected processing/failed state. Current state: ${reminder.status}. Skipping retry logic for reminder status update.`,
        'handleFailure',
      );
      // If the execution failed but the reminder wasn't processing,
      // we might not want to retry the reminder itself, just log the execution failure.
      return;
    }

    const currentAttempt = reminder.execution_count || 0;

    if (currentAttempt >= this.maxRetries) {
      // Max retries reached, mark reminder as permanently failed
      reminder.status = ReminderState.FAILED_PERMANENTLY;
      this.logger.fatal(
        `Reminder ${reminder.reminder_id} reached max retries (${this.maxRetries}). Setting status to FAILED_PERMANENTLY.`,
      );
    } else {
      // Still within retry limits, mark reminder as FAILED (to be retried)
      // Note: The actual retry mechanism might be handled by RetryStrategyService
      // based on the execution status being FAILED. This update here is for the Reminder entity's status.
      reminder.status = ReminderState.FAILED;
      this.logger.warn(
        `Reminder ${reminder.reminder_id} failed (Attempt ${currentAttempt + 1}/${this.maxRetries}). Will be retried by strategy.`,
      );
    }

    await this.reminderRepo.save(reminder);
    this.logger.debug(
      `Updated reminder ${reminder.reminder_id} status to ${reminder.status}.`,
    );
  }

  /**
   * Handles the success of a reminder execution.
   * Updates the execution status to SUCCESS and updates the reminder's last triggered time,
   * execution count, and calculates the next trigger time.
   * @param reminder The Reminder entity.
   * @param execution The ReminderExecution entity that succeeded.
   */
  async handleSuccess(
    reminder: Reminder,
    execution: ReminderExecution,
  ): Promise<void> {
    this.logger.log(
      `Handling success for reminder ID: ${reminder.reminder_id}`,
      'handleSuccess',
    );

    // Use the enum for status assignment for the execution
    execution.status = ReminderExecutionStatus.SUCCESS;
    await this.executionRepo.save(execution);
    this.logger.debug(
      `Updated execution ${execution.execution_id} to status SUCCESS.`,
    );

    // Update reminder status to SUCCESS and reset retry-related fields if necessary.
    // Assuming ReminderState.SUCCESS is for the Reminder entity's status.
    reminder.status = ReminderState.SUCCESS; // Adjust if Reminder entity uses a specific enum for its status field
    reminder.last_triggered_at = new Date();
    // Increment execution count. If this was a retry, the count might have been incremented already.
    // Consider if execution_count should be incremented here or only when triggering.
    reminder.execution_count = (reminder.execution_count || 0) + 1;

    // Calculate the next trigger time. Handle potential errors from ReminderScheduleUtil.
    try {
      const nextTrigger = ReminderScheduleUtil.calculateNextTrigger(
        reminder.schedule_config,
        reminder.timezone || 'UTC', // Ensure timezone is handled
        new Date(), // Use current date for calculation
      );
      reminder.next_trigger_at = nextTrigger;
      this.logger.debug(
        `Calculated next trigger for reminder ${reminder.reminder_id}: ${nextTrigger}`,
      );
    } catch (scheduleError) {
      this.logger.error(
        `Failed to calculate next trigger time for reminder ${reminder.reminder_id}. Error: ${scheduleError.message}`,
        scheduleError.stack,
        'handleSuccess',
      );
      // If next trigger calculation fails, it might indicate a permanent issue.
      reminder.status = ReminderState.FAILED_PERMANENTLY;
      // We might also want to create a specific execution record for this failure.
    }

    await this.reminderRepo.save(reminder);
    this.logger.debug(
      `Updated reminder ${reminder.reminder_id} status to ${reminder.status}.`,
    );
  }
}
