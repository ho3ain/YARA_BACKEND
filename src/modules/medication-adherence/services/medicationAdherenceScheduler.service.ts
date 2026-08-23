import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { MedicationOccurrenceReconciliationService } from './medicationOccurrenceReconciliation.service';

@Injectable()
export class MedicationAdherenceSchedulerService {
  private readonly logger = new Logger(
    MedicationAdherenceSchedulerService.name,
  );

  constructor(
    private readonly reconciliation: MedicationOccurrenceReconciliationService,
  ) {}

  /** Persistent-plan reconciliation is recoverable and safe after downtime. */
  @Cron(CronExpression.EVERY_10_MINUTES)
  async detectMissedDoses() {
    const result = await this.reconciliation.reconcileAllDue(new Date());
    this.logger.log(
      `Adherence reconciliation completed: ${result.occurrences} occurrences`,
    );
    return { scanned: true, ...result };
  }
}
