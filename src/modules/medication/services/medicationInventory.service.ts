import {
  BadRequestException,
  Injectable,
  NotFoundException,
  Logger,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';

import { MedicationInventory } from '../../../entities/medication/medication-inventory.entity';
import { CreateMedicationInventoryDto } from '../dto/create-medication-inventory.dto';
import { PatientMedicationService } from './patientMedication.service';
import { ReminderCoreService } from '../../reminder-core/services/reminderCore.service';

@Injectable()
export class MedicationInventoryService {
  private readonly logger = new Logger(MedicationInventoryService.name);

  constructor(
    @InjectRepository(MedicationInventory)
    private readonly medicationInventoryRepo: Repository<MedicationInventory>,

    private readonly patientMedicationService: PatientMedicationService,

    private readonly reminderCore: ReminderCoreService,

    private readonly dataSource: DataSource,
  ) {}

  async upsertInventory(patientId: string, dto: CreateMedicationInventoryDto) {
    const pm = await this.patientMedicationService.getPatientMedicationOrFail(
      patientId,
      dto.patient_medication_id,
    );

    this.assertValidInventoryPayload(
      dto.initial_count,
      dto.remaining_count,
      dto.refill_threshold,
    );

    let inv = await this.medicationInventoryRepo.findOne({
      where: {
        patient_medication_id: pm.patient_medication_id,
      },
      relations: ['patient_medication'],
    });

    if (!inv) {
      inv = this.medicationInventoryRepo.create({
        patient_medication_id: pm.patient_medication_id,
        initial_count: dto.initial_count,
        remaining_count: dto.remaining_count ?? dto.initial_count,
        refill_threshold: dto.refill_threshold ?? 5,
      });
    } else {
      const nextInitialCount = dto.initial_count;
      const nextRemainingCount =
        dto.remaining_count !== undefined
          ? dto.remaining_count
          : inv.remaining_count;
      const nextRefillThreshold =
        dto.refill_threshold !== undefined
          ? dto.refill_threshold
          : inv.refill_threshold;

      this.assertValidInventoryPayload(
        nextInitialCount,
        nextRemainingCount,
        nextRefillThreshold,
      );

      inv.initial_count = nextInitialCount;
      inv.remaining_count = nextRemainingCount;
      inv.refill_threshold = nextRefillThreshold;
      inv.last_updated_count = new Date();
    }

    const saved = await this.medicationInventoryRepo.save(inv);

    await this.handleRefillState(saved, pm.patient_id);

    return saved;
  }

  async consumeMedication(patientMedicationId: string, quantity: number) {
    if (!Number.isInteger(quantity) || quantity <= 0) {
      throw new BadRequestException('Quantity must be a positive integer');
    }

    const queryRunner = this.dataSource.createQueryRunner();

    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      const inventory = await queryRunner.manager
        .createQueryBuilder(MedicationInventory, 'inv')
        .leftJoinAndSelect('inv.patient_medication', 'pm')
        .setLock('pessimistic_write')
        .where('inv.patient_medication_id = :id', { id: patientMedicationId })
        .getOne();

      if (!inventory) {
        throw new NotFoundException('Inventory not found');
      }

      if (inventory.remaining_count < quantity) {
        throw new BadRequestException('Not enough medication remaining');
      }

      inventory.remaining_count -= quantity;
      inventory.last_taken_at = new Date();
      inventory.last_updated_count = new Date();

      await queryRunner.manager.save(inventory);

      await queryRunner.commitTransaction();

      const patientId = inventory.patient_medication?.patient_id;
      if (patientId) {
        await this.handleRefillState(inventory, patientId);
      } else {
        this.logger.warn(
          `patient_id was not available for inventory ${inventory.inventory_id}`,
        );
      }

      return inventory;
    } catch (err) {
      await queryRunner.rollbackTransaction();
      throw err;
    } finally {
      await queryRunner.release();
    }
  }

  async getInventory(patientId: string, patientMedicationId: string) {
    await this.patientMedicationService.getPatientMedicationOrFail(
      patientId,
      patientMedicationId,
    );

    const inv = await this.medicationInventoryRepo.findOne({
      where: {
        patient_medication_id: patientMedicationId,
      },
      relations: ['patient_medication'],
    });

    if (!inv) throw new NotFoundException('Inventory not found');

    return inv;
  }

  private async handleRefillState(
    inventory: MedicationInventory,
    patientId: string,
  ) {
    const activeReminder = await this.reminderCore.findActiveReminder(
      'medication_refill',
      inventory.inventory_id,
    );

    const shouldTrigger =
      inventory.remaining_count <= inventory.refill_threshold;

    if (shouldTrigger) {
      if (activeReminder) {
        return;
      }

      await this.createRefillReminder(inventory, patientId);
      return;
    }

    if (activeReminder) {
      await this.cancelExistingRefillReminder(inventory);
    }
  }

  private async createRefillReminder(
    inventory: MedicationInventory,
    patientId: string,
  ) {
    await this.reminderCore.createReminder({
      patient_id: patientId,
      entity_type: 'medication_refill',
      entity_id: inventory.inventory_id,
      timezone: 'UTC',
      schedule_config: {
        type: 'once',
      },
    });
  }

  private async cancelExistingRefillReminder(inventory: MedicationInventory) {
    await this.reminderCore.cancelReminderByEntity(
      'medication_refill',
      inventory.inventory_id,
    );
  }

  private assertValidInventoryPayload(
    initialCount: number,
    remainingCount: number | undefined,
    refillThreshold: number | undefined,
  ) {
    if (!Number.isInteger(initialCount) || initialCount < 1) {
      throw new BadRequestException('initial_count must be a positive integer');
    }

    if (remainingCount !== undefined) {
      if (!Number.isInteger(remainingCount) || remainingCount < 0) {
        throw new BadRequestException(
          'remaining_count must be a non-negative integer',
        );
      }

      if (remainingCount > initialCount) {
        throw new BadRequestException(
          'remaining_count cannot be greater than initial_count',
        );
      }
    }

    if (refillThreshold !== undefined) {
      if (!Number.isInteger(refillThreshold) || refillThreshold < 0) {
        throw new BadRequestException(
          'refill_threshold must be a non-negative integer',
        );
      }

      if (refillThreshold > initialCount) {
        throw new BadRequestException(
          'refill_threshold cannot be greater than initial_count',
        );
      }
    }
  }
}
