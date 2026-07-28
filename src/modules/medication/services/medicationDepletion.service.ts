import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { MoreThanOrEqual, Repository } from 'typeorm';

import { MedicationInventory } from '../../../entities/medication/medication-inventory.entity';
import { MedicationIntakeLog } from '../../../entities/medication/medication-intake-log.entity';

import { DepletionCalculator } from '../utils/depletionCalculator.util';
import { MedicationRefillIntelligenceService } from './medicationRefillIntelligence.service';
import { MedicationIntakeStatus } from '../utils/medicationIntakeStatus.enum';

@Injectable()
export class MedicationDepletionService {
  private readonly logger = new Logger(MedicationDepletionService.name);

  constructor(
    @InjectRepository(MedicationInventory)
    private readonly inventoryRepo: Repository<MedicationInventory>,

    @InjectRepository(MedicationIntakeLog)
    private readonly intakeLogRepo: Repository<MedicationIntakeLog>,

    private readonly refillIntelligence: MedicationRefillIntelligenceService,
  ) {}

  async updatePrediction(patientMedicationId: string): Promise<Date | null> {
    const inventory = await this.inventoryRepo.findOne({
      where: {
        patient_medication_id: patientMedicationId,
      },
      relations: ['patient_medication'],
    });

    if (!inventory) return null;

    if (inventory.remaining_count <= 0) {
      const now = new Date();

      inventory.depletion_estimated_at = now;
      await this.inventoryRepo.save(inventory);

      if (!inventory.refill_in_progress) {
        await this.safeEvaluateInventory(inventory);
      }

      return now;
    }

    const lookbackDays = 14;
    const since = new Date(Date.now() - lookbackDays * 24 * 60 * 60 * 1000);

    const takenLogsCount = await this.intakeLogRepo.count({
      where: {
        patient_medication_id: patientMedicationId,
        status: MedicationIntakeStatus.TAKEN,
        taken_at: MoreThanOrEqual(since),
      },
    });

    const dailyRate = DepletionCalculator.calculateDailyRate(
      takenLogsCount,
      lookbackDays,
    );

    if (!dailyRate || dailyRate <= 0) {
      return null;
    }

    const depletionDate = DepletionCalculator.estimateDepletionDate(
      inventory.remaining_count,
      dailyRate,
    );

    inventory.depletion_estimated_at = depletionDate;
    await this.inventoryRepo.save(inventory);

    if (!inventory.refill_in_progress) {
      await this.safeEvaluateInventory(inventory);
    }

    return depletionDate;
  }

  async getPredictionSummary(patientMedicationId: string) {
    const depletionDate = await this.updatePrediction(patientMedicationId);

    const inventory = await this.inventoryRepo.findOne({
      where: { patient_medication_id: patientMedicationId },
      relations: ['patient_medication'],
    });

    if (!inventory) {
      return null;
    }

    if (!depletionDate) {
      return {
        patient_medication_id: patientMedicationId,
        remaining_count: inventory.remaining_count,
        depletion_estimated_at: inventory.depletion_estimated_at,
        remaining_days: null,
        refill_in_progress: inventory.refill_in_progress,
        prediction_confidence: 'LOW',
      };
    }

    const ms = depletionDate.getTime() - Date.now();
    const remaining_days = Math.max(0, Math.ceil(ms / (24 * 60 * 60 * 1000)));

    let prediction_confidence: 'LOW' | 'MEDIUM' | 'HIGH' = 'MEDIUM';

    if (remaining_days <= 3) prediction_confidence = 'HIGH';
    if (remaining_days > 30) prediction_confidence = 'LOW';

    return {
      patient_medication_id: patientMedicationId,
      remaining_count: inventory.remaining_count,
      depletion_estimated_at: depletionDate,
      remaining_days,
      refill_in_progress: inventory.refill_in_progress,
      prediction_confidence,
    };
  }

  private async safeEvaluateInventory(inventory: MedicationInventory) {
    try {
      await this.refillIntelligence.evaluateInventory(inventory);
    } catch (error) {
      this.logger.error(
        `Refill intelligence failed for inventory ${inventory.inventory_id}`,
        error instanceof Error ? error.stack : String(error),
      );
    }
  }
}
