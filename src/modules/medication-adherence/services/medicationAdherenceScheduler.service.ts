import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { CRON_SCHEDULES } from '../../../common/scheduler/cron-schedules';
import {
  SchedulerFailureReporter,
  runGuardedCron,
} from '../../../common/scheduler/scheduler-failure';

import { MedicationOccurrenceReconciliationService } from './medicationOccurrenceReconciliation.service';

@Injectable()
export class MedicationAdherenceSchedulerService {
  private readonly cronFailures = new SchedulerFailureReporter(
    new Logger(MedicationAdherenceSchedulerService.name),
  );

  private readonly logger = new Logger(
    MedicationAdherenceSchedulerService.name,
  );

  constructor(
    private readonly reconciliation: MedicationOccurrenceReconciliationService,
  ) {}

  @Cron(CRON_SCHEDULES.medicationAdherence)
  async detectMissedDosesCron() {
    return runGuardedCron(
      this.cronFailures,
      'medication-adherence',
      { scanned: false, plans: 0, occurrences: 0 },
      () => this.detectMissedDoses(),
    );
  }

  /** Persistent-plan reconciliation is recoverable and safe after downtime. */
  async detectMissedDoses() {
    const result = await this.reconciliation.reconcileAllDue(new Date());
    this.logger.log(
      `Adherence reconciliation completed: ${result.occurrences} occurrences`,
    );
    return { scanned: true, ...result };
  }
}
