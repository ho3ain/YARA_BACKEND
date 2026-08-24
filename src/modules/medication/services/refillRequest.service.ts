import {
  BadRequestException,
  ConflictException,
  Injectable,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { MedicationInventory } from '../../../entities/medication/medication-inventory.entity';
import { RefillRequest } from '../../../entities/medication/refill-request.entity';
import { ReminderCoreService } from '../../reminder-core/services/reminderCore.service';
import { CreateRefillRequestDto } from '../dto/create-refill-request.dto';
import { PatientMedicationService } from './patientMedication.service';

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

  private isPendingUniqueViolation(error: unknown): boolean {
    return (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === '23505' &&
      (!('constraint' in error) ||
        error.constraint === 'UQ_refill_requests_pending_patient_medication')
    );
  }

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

    let saved: RefillRequest | null = null;
    let inventoryIdToCancelReminder: string | null = null;
    try {
      await this.dataSource.transaction(async (manager) => {
        saved = await manager.save(
          RefillRequest,
          manager.create(RefillRequest, {
            patient_id: patientId,
            patient_medication_id: pm.patient_medication_id,
            pharmacy_id: dto.pharmacy_id ?? null,
            status: 'PENDING',
            note: dto.note ?? null,
          }),
        );

        const inventory = await manager.findOne(MedicationInventory, {
          where: { patient_medication_id: pm.patient_medication_id },
        });
        if (inventory) {
          inventory.refill_in_progress = true;
          inventory.last_updated_count = new Date();
          await manager.save(MedicationInventory, inventory);
          inventoryIdToCancelReminder = inventory.inventory_id;
        }
      });
    } catch (error: unknown) {
      if (this.isPendingUniqueViolation(error)) {
        throw new ConflictException(
          'There is already a pending refill request for this medication',
        );
      }
      throw error;
    }

    if (!saved) {
      // PH3-QA-01: Was `throw new Error(...)`. Internal data
      // inconsistency — should surface as 500, not generic 500
      // via Nest's default error handler.
      throw new InternalServerErrorException(
        'Refill request transaction produced no row',
      );
    }
    if (inventoryIdToCancelReminder) {
      await this.cancelRefillReminderSafely(inventoryIdToCancelReminder);
    } else {
      this.logger.warn(
        `No inventory found for patient_medication_id=${pm.patient_medication_id}; refill reminder was not cancelled`,
      );
    }
    return saved;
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
