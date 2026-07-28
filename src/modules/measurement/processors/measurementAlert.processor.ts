import { Processor, Process } from '@nestjs/bull';
import type { Job } from 'bullmq';
import { Logger } from '@nestjs/common';

import { MeasurementAlertService } from '../services/measurementAlert.service';

@Processor('measurement-alert')
export class MeasurementAlertProcessor {
  private readonly logger = new Logger(MeasurementAlertProcessor.name);

  constructor(private readonly alertService: MeasurementAlertService) {}

  @Process('analyze')
  async handleAnalyze(job: Job<{ recordId: string }>) {
    try {
      const { recordId } = job.data;

      this.logger.log(`Analyzing record ${recordId}`);

      await this.alertService.analyzeRecord(recordId);

      this.logger.log(`Analysis completed for ${recordId}`);
    } catch (error) {
      this.logger.error(`Failed processing measurement alert job`, error.stack);
      throw error;
    }
  }
}
