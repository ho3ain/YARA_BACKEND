import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { MedicationInventory } from '../../../entities/medication/medication-inventory.entity';
import { ReminderCoreService } from '../../reminder-core/services/reminderCore.service';
import { MedicationRefillPolicyService } from './medicationRefillPolicy.service';

@Injectable()
export class MedicationRefillIntelligenceService {
  private readonly logger = new Logger(
    MedicationRefillIntelligenceService.name,
  );

  constructor(
    @InjectRepository(MedicationInventory)
    private readonly inventoryRepo: Repository<MedicationInventory>,

    private readonly reminderCore: ReminderCoreService,

    private readonly policy: MedicationRefillPolicyService,
  ) {}

  async evaluateInventory(inventory: MedicationInventory) {
    if (!inventory.depletion_estimated_at) {
      return;
    }

    // RV-B015 (P2): a refill that has already been requested must not generate
    // another "you are running low" reminder. The per-intake path
    // (MedicationDepletionService.updatePrediction) already skipped the whole
    // evaluation when `refill_in_progress` was set, but this method is also
    // reached directly by MedicationRefillScheduler -> evaluateAll() every six
    // hours, which did not apply that guard. A patient who had an open refill
    // request therefore kept receiving refill reminders. Guarding here covers
    // every caller and mirrors the existing per-intake behaviour exactly.
    if (inventory.refill_in_progress) {
      return;
    }

    const shouldTrigger = this.policy.shouldTriggerRefill(
      inventory.depletion_estimated_at,
    );

    const activeReminder = await this.reminderCore.findActiveReminder(
      'medication_refill',
      inventory.inventory_id,
    );

    if (!shouldTrigger) {
      if (activeReminder) {
        await this.reminderCore.cancelReminderByEntity(
          'medication_refill',
          inventory.inventory_id,
        );
      }

      return;
    }

    if (activeReminder) {
      return;
    }

    await this.reminderCore.createReminder({
      patient_id: inventory.patient_medication.patient_id,
      entity_type: 'medication_refill',
      entity_id: inventory.inventory_id,
      timezone: 'UTC',
      schedule_config: {
        type: 'once',
      },
    });
  }

  async evaluateAll() {
    const inventories = await this.inventoryRepo.find({
      relations: ['patient_medication'],
    });

    for (const inv of inventories) {
      try {
        await this.evaluateInventory(inv);
      } catch (error) {
        this.logger.error(
          `Failed to evaluate inventory ${inv.inventory_id}`,
          error instanceof Error ? error.stack : String(error),
        );
      }
    }
  }
}
