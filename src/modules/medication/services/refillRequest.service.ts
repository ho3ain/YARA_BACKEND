import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
} from '@nestjs/common';

import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';

import { RefillRequest } from '../../../entities/medication/refill-request.entity';
import { MedicationInventory } from '../../../entities/medication/medication-inventory.entity';

import { CreateRefillRequestDto } from '../dto/create-refill-request.dto';
import { PatientMedicationService } from './patientMedication.service';
import { ReminderCoreService } from '../../reminder-core/services/reminderCore.service';

@Injectable()
export class RefillRequestService {
  private readonly logger = new Logger(RefillRequestService.name);

  constructor(
    @InjectRepository(RefillRequest)
    private readonly refillRequestRepo: Repository<RefillRequest>,

    @InjectRepository(MedicationInventory)
    private readonly inventoryRepo: Repository<MedicationInventory>,

    private readonly patientMedicationService: PatientMedicationService,

    private readonly reminderCore: ReminderCoreService,

    private readonly dataSource: DataSource,
  ) {}

  async createRefillRequest(patientId: string, dto: CreateRefillRequestDto) {
    const pm = await this.patientMedicationService.getPatientMedicationOrFail(
      patientId,
      dto.patient_medication_id,
    );

    if (!pm.is_active) {
      throw new BadRequestException(
        'Cannot request refill for inactive medication',
      );
    }

    if (!dto.pharmacy_id) {
      throw new BadRequestException('pharmacy_id is required');
    }

    const hasPending = await this.refillRequestRepo.exist({
      where: {
        patient_medication_id: pm.patient_medication_id,
        status: 'PENDING',
      },
    });

    if (hasPending) {
      throw new ConflictException(
        'There is already a pending refill request for this medication',
      );
    }

    let saved: RefillRequest;
    let inventoryIdToCancelReminder: string | null = null;

    await this.dataSource.transaction(async (manager) => {
      const request = manager.create(RefillRequest, {
        patient_id: patientId,
        patient_medication_id: pm.patient_medication_id,
        pharmacy_id: dto.pharmacy_id,
        status: 'PENDING',
        note: dto.note ?? null,
      });

      saved = await manager.save(RefillRequest, request);

      const inventory = await manager.findOne(MedicationInventory, {
        where: {
          patient_medication_id: pm.patient_medication_id,
        },
      });

      if (inventory) {
        inventory.refill_in_progress = true;
        inventory.last_updated_count = new Date();

        await manager.save(MedicationInventory, inventory);

        inventoryIdToCancelReminder = inventory.inventory_id;
      }
    });

    if (inventoryIdToCancelReminder) {
      await this.cancelRefillReminderSafely(inventoryIdToCancelReminder);
    } else {
      this.logger.warn(
        `No inventory found for patient_medication_id=${pm.patient_medication_id}; refill reminder was not cancelled`,
      );
    }

    return saved!;
  }

  private async cancelRefillReminderSafely(inventoryId: string) {
    try {
      await this.reminderCore.cancelReminderByEntity(
        'medication_refill',
        inventoryId,
      );
    } catch (error) {
      this.logger.error(
        `Failed to cancel refill reminder for inventory ${inventoryId}`,
        error instanceof Error ? error.stack : String(error),
      );
    }
  }
}
