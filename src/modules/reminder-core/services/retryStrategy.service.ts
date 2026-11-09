import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { CRON_SCHEDULES } from '../../../common/scheduler/cron-schedules';
import {
  SchedulerFailureReporter,
  runGuardedCron,
} from '../../../common/scheduler/scheduler-failure';

import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import {
  ReminderExecution,
  ReminderExecutionStatus,
} from '../../../entities/reminder/reminder-execution.entity';
import { DeadLetterQueueService } from './deadLetterQueue.service';
import { ReminderOccurrenceService } from './reminderOccurrence.service';

@Injectable()
export class RetryStrategyService {
  private readonly cronFailures = new SchedulerFailureReporter(
    new Logger(RetryStrategyService.name),
  );

  private readonly logger = new Logger(RetryStrategyService.name);
  private readonly maxRetries = 3;

  constructor(
    @InjectRepository(ReminderExecution)
    private readonly executionRepo: Repository<ReminderExecution>,
    private readonly occurrences: ReminderOccurrenceService,
    private readonly deadLetterQueue: DeadLetterQueueService,
  ) {}

  /** Scheduler owns retry dispatch; this service only controls retry eligibility. */
  @Cron(CRON_SCHEDULES.reminderRetry)
  async handleRetriesCron() {
    return runGuardedCron(
      this.cronFailures,
      'reminder-retry',
      { failed: 0, occurrences: 0 },
      () => this.handleRetries(),
    );
  }

  async handleRetries() {
    const rows = await this.executionRepo
      .createQueryBuilder('execution')
      .leftJoinAndSelect('execution.occurrence', 'occurrence')
      .where('execution.status = :status', {
        status: ReminderExecutionStatus.FAILED,
      })
      .andWhere('execution.occurrence_id IS NOT NULL')
      .orderBy('execution.triggered_at', 'ASC')
      .take(100)
      .getMany();

    const occurrenceIds = [...new Set(rows.map((row) => row.occurrence_id))];
    for (const occurrenceId of occurrenceIds) {
      if (!occurrenceId) continue;
      const attempts = await this.executionRepo.count({
        where: { occurrence_id: occurrenceId },
      });
      const latest = rows
        .filter((row) => row.occurrence_id === occurrenceId)
        .sort((a, b) => b.triggered_at.getTime() - a.triggered_at.getTime())[0];

      if (!latest || latest.occurrence?.dispatched_at) continue;
      if (attempts >= this.maxRetries) {
        await this.deadLetterQueue.sendToDeadLetterQueue(
          latest,
          new Error(`Max retries reached (${this.maxRetries}).`),
        );
        await this.occurrences.markDeliveryFailed(occurrenceId);
        this.logger.error(`Occurrence ${occurrenceId} delivery exhausted`);
      } else {
        await this.occurrences.releaseClaim(occurrenceId);
      }
    }
    return { failed: rows.length, occurrences: occurrenceIds.length };
  }
}
