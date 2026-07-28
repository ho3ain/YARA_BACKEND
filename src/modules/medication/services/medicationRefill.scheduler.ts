import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';

import { MedicationRefillIntelligenceService } from './medicationRefillIntelligence.service';

@Injectable()
export class MedicationRefillScheduler {
  private readonly logger = new Logger(MedicationRefillScheduler.name);

  constructor(
    private readonly refillService: MedicationRefillIntelligenceService,
  ) {}

  @Cron('0 */6 * * *')
  async runRefillEvaluation() {
    try {
      await this.refillService.evaluateAll();
    } catch (error) {
      this.logger.error(
        'Refill evaluation cron failed',
        error instanceof Error ? error.stack : String(error),
      );
    }
  }
}
