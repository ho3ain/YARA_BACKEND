import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import {
  ReminderExecution,
  ReminderExecutionStatus,
} from '../../../entities/reminder/reminder-execution.entity';
import { Reminder } from '../../../entities/reminder/reminder.entity';

/**
 * @deprecated Technical execution state is now handled by ReminderCoreService
 * and RetryStrategyService. Kept as a compatibility adapter for old callers.
 */
@Injectable()
export class FailureStateMachineService {
  constructor(
    @InjectRepository(ReminderExecution)
    private readonly executionRepo: Repository<ReminderExecution>,
  ) {}

  async handleFailure(
    _reminder: Reminder,
    execution: ReminderExecution,
    error: Error,
  ) {
    execution.status = ReminderExecutionStatus.FAILED;
    execution.error_message = error.message;
    await this.executionRepo.save(execution);
  }

  async handleSuccess(_reminder: Reminder, execution: ReminderExecution) {
    execution.status = ReminderExecutionStatus.SUCCESS;
    execution.error_message = null;
    await this.executionRepo.save(execution);
  }
}
