import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { InjectRepository } from '@nestjs/typeorm';
import { Between, Repository } from 'typeorm';
import { MedicationAdherence } from '../../../entities/medication/medication-adherence.entity';
import { AdherenceStatus } from '../enums/adherence-status.enum';

@Injectable()
export class MedicationAdherenceSchedulerService {
  private readonly logger = new Logger(
    MedicationAdherenceSchedulerService.name,
  );

  constructor(
    @InjectRepository(MedicationAdherence)
    private readonly adherenceRepo: Repository<MedicationAdherence>,
    private readonly eventEmitter: EventEmitter2,
  ) {}

  @Cron(CronExpression.EVERY_10_MINUTES)
  async detectMissedDoses() {
    const now = new Date();
    const missedWindowStart = new Date(now.getTime() - 90 * 60 * 1000);
    const missedWindowEnd = new Date(now.getTime() - 60 * 60 * 1000);
    const occurrences = await this.adherenceRepo.find({
      where: {
        status: AdherenceStatus.PENDING,
        expected_at: Between(missedWindowStart, missedWindowEnd),
      },
      relations: ['patient_medication'],
    });

    if (!occurrences.length) {
      return { scanned: true, updated: 0 };
    }

    occurrences.forEach((occurrence) => {
      occurrence.status = AdherenceStatus.MISSED;
    });
    await this.adherenceRepo.save(occurrences);

    for (const occurrence of occurrences) {
      this.eventEmitter.emit('medication.missed', {
        patientMedicationId: occurrence.patient_medication_id,
        medicationPlanId: occurrence.medication_plan_id,
        patientId: occurrence.patient_medication?.patient_id ?? null,
        expectedAt: occurrence.expected_at,
        detectedAt: now,
      });
    }

    this.logger.warn(
      `Missed dose scan completed. Updated occurrences: ${occurrences.length}`,
    );
    return { scanned: true, updated: occurrences.length };
  }
}
