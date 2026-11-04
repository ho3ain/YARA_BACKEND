import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Logger,
  Optional,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, Repository } from 'typeorm';

import { MedicationInventory } from '../../../entities/medication/medication-inventory.entity';
import { PatientMedication } from '../../../entities/medication/patient-medication.entity';
import { PatientAccessService } from '../../userProfile/services/patientAccess.service';
import { CaregiverPermission } from '../../userProfile/enums/caregiver-permission.enum';
import { AuditService } from '../../audit/services/audit.service';
import {
  MedicationInventoryEvent,
  MedicationInventoryEventType,
} from '../../../entities/medication/medication-inventory-event.entity';
import { CreateMedicationInventoryDto } from '../dto/create-medication-inventory.dto';
import {
  ApplyMedicationInventoryEventDto,
  MedicationInventoryClientEventType,
} from '../dto/apply-medication-inventory-event.dto';
import { UpdateMedicationInventorySettingsDto } from '../dto/update-medication-inventory-settings.dto';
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
    private readonly patientAccess: PatientAccessService,
    private readonly audit: AuditService,

    // Optional only for older direct unit-test construction. Production
    // registers the ledger entity in MedicationModule.
    @Optional()
    @InjectRepository(MedicationInventoryEvent)
    private readonly inventoryEventRepo?: Repository<MedicationInventoryEvent>,
  ) {}

  private eventRepository(): Repository<MedicationInventoryEvent> {
    return (
      this.inventoryEventRepo ??
      this.dataSource.getRepository(MedicationInventoryEvent)
    );
  }

  private async recordInventoryEvent(input: {
    inventory: MedicationInventory;
    eventType: MedicationInventoryEventType;
    quantityDelta: number;
    clientEventId?: string | null;
    note?: string | null;
    createdByUserId?: string | null;
  }): Promise<MedicationInventoryEvent | null> {
    if (input.quantityDelta === 0) return null;
    const repo = this.eventRepository();
    return repo.save(
      repo.create({
        inventory_id: input.inventory.inventory_id,
        patient_medication_id: input.inventory.patient_medication_id,
        client_event_id: input.clientEventId ?? null,
        event_type: input.eventType,
        quantity_delta: input.quantityDelta,
        resulting_remaining_count: input.inventory.remaining_count,
        note: input.note?.trim() || null,
        created_by_user_id: input.createdByUserId ?? null,
      }),
    );
  }

  async upsertInventory(
    patientId: string,
    dto: CreateMedicationInventoryDto,
    actorUserId?: string,
  ) {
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

    const isNew = !inv;
    const previousRemaining = inv?.remaining_count;

    if (!inv) {
      inv = this.medicationInventoryRepo.create({
        patient_medication_id: pm.patient_medication_id,
        initial_count: dto.initial_count,
        remaining_count: dto.remaining_count ?? dto.initial_count,
        refill_threshold: dto.refill_threshold ?? 5,
        refill_reminder_enabled: dto.refill_reminder_enabled ?? true,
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
      if (dto.refill_reminder_enabled !== undefined) {
        inv.refill_reminder_enabled = dto.refill_reminder_enabled;
      }
      inv.last_updated_count = new Date();
    }

    const saved = await this.medicationInventoryRepo.save(inv);

    // The absolute upsert remains for initial setup/backward compatibility;
    // its stock effect is now ledger-visible instead of unexplained.
    if (isNew) {
      await this.recordInventoryEvent({
        inventory: saved,
        eventType: MedicationInventoryEventType.INITIAL_SETUP,
        quantityDelta: saved.remaining_count,
        createdByUserId: actorUserId,
      });
    } else if (
      previousRemaining !== undefined &&
      previousRemaining !== saved.remaining_count
    ) {
      await this.recordInventoryEvent({
        inventory: saved,
        eventType: MedicationInventoryEventType.MANUAL_ADJUSTMENT,
        quantityDelta: saved.remaining_count - previousRemaining,
        createdByUserId: actorUserId,
      });
    }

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
      await queryRunner.manager.save(MedicationInventoryEvent, {
        inventory_id: inventory.inventory_id,
        patient_medication_id: inventory.patient_medication_id,
        client_event_id: null,
        event_type: MedicationInventoryEventType.CONSUMPTION,
        quantity_delta: -quantity,
        resulting_remaining_count: inventory.remaining_count,
        note: null,
        created_by_user_id: null,
      });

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

  async updateInventorySettings(
    patientId: string,
    patientMedicationId: string,
    dto: UpdateMedicationInventorySettingsDto,
  ) {
    const pm = await this.patientMedicationService.getPatientMedicationOrFail(
      patientId,
      patientMedicationId,
    );
    if (
      dto.refill_threshold === undefined &&
      dto.refill_reminder_enabled === undefined
    ) {
      throw new BadRequestException(
        'At least one inventory setting must be provided',
      );
    }

    const inventory = await this.medicationInventoryRepo.findOne({
      where: { patient_medication_id: pm.patient_medication_id },
      relations: ['patient_medication'],
    });
    if (!inventory) throw new NotFoundException('Inventory not found');

    if (dto.expected_updated_at) {
      const expected = Date.parse(dto.expected_updated_at);
      const actual = new Date(inventory.updated_at).getTime();
      if (!Number.isFinite(expected) || expected !== actual) {
        throw new ConflictException(
          'Medication inventory changed on the server since it was last read',
        );
      }
    }

    if (dto.refill_threshold !== undefined) {
      // A warning level may legitimately exceed the stock registered so
      // far; only wholeness/non-negativity is enforced (see
      // assertValidInventoryPayload for the rationale).
      if (!Number.isInteger(dto.refill_threshold) || dto.refill_threshold < 0) {
        throw new BadRequestException(
          'refill_threshold must be a non-negative integer',
        );
      }
      inventory.refill_threshold = dto.refill_threshold;
    }
    if (dto.refill_reminder_enabled !== undefined) {
      inventory.refill_reminder_enabled = dto.refill_reminder_enabled;
    }

    const saved = await this.medicationInventoryRepo.save(inventory);
    await this.handleRefillState(saved, pm.patient_id);
    return saved;
  }

  async listInventoryEvents(
    patientId: string,
    patientMedicationId: string,
    limit = 20,
  ) {
    const pm = await this.patientMedicationService.getPatientMedicationOrFail(
      patientId,
      patientMedicationId,
    );
    const inventory = await this.medicationInventoryRepo.findOne({
      where: { patient_medication_id: pm.patient_medication_id },
    });
    if (!inventory) return [];

    const safeLimit = Math.min(Math.max(Math.floor(limit) || 20, 1), 100);
    return this.eventRepository().find({
      where: { inventory_id: inventory.inventory_id },
      order: { created_at: 'DESC' },
      take: safeLimit,
    });
  }

  /**
   * Apply one whole-unit package addition or counted manual correction.
   *
   * The inventory row is locked for the whole read-modify-write, and the
   * event is inserted in the same transaction. A replay with the same
   * client_event_id returns the original event; the delta is not reapplied.
   */
  async applyInventoryEvent(
    patientId: string,
    patientMedicationId: string,
    dto: ApplyMedicationInventoryEventDto,
    actorUserId?: string,
  ) {
    const pm = await this.patientMedicationService.getPatientMedicationOrFail(
      patientId,
      patientMedicationId,
    );

    let packageDelta: number | null = null;
    if (dto.event_type === MedicationInventoryClientEventType.PACKAGE_ADDED) {
      const hasPackageFields =
        dto.package_quantity !== undefined || dto.package_count !== undefined;
      if (hasPackageFields) {
        if (
          dto.package_quantity === undefined ||
          dto.package_count === undefined
        ) {
          throw new BadRequestException(
            'package_quantity and package_count must be provided together',
          );
        }
        packageDelta = dto.package_quantity * dto.package_count;
        if (
          dto.quantity_delta !== undefined &&
          dto.quantity_delta !== packageDelta
        ) {
          throw new BadRequestException(
            'quantity_delta does not match package_quantity × package_count',
          );
        }
      } else if (dto.quantity_delta !== undefined) {
        packageDelta = dto.quantity_delta;
      }
      if (
        packageDelta === null ||
        !Number.isInteger(packageDelta) ||
        packageDelta < 1 ||
        packageDelta > 1_000_000
      ) {
        throw new BadRequestException(
          'A package addition requires a positive whole-unit quantity',
        );
      }
    } else {
      if (
        dto.target_remaining_count === undefined ||
        !Number.isInteger(dto.target_remaining_count) ||
        dto.target_remaining_count < 0 ||
        dto.target_remaining_count > 1_000_000
      ) {
        throw new BadRequestException(
          'A manual adjustment requires a non-negative whole-unit target count',
        );
      }
    }

    if (!actorUserId)
      throw new ForbiddenException('Authenticated inventory actor is required');
    const result = await this.dataSource.transaction(async (manager) => {
      await this.patientAccess.lockCurrentCaregiverAccess(
        manager,
        patientId,
        actorUserId,
        CaregiverPermission.EDIT_MEDICATIONS,
      );
      const ownedMedication = await manager
        .getRepository(PatientMedication)
        .findOne({
          where: {
            patient_medication_id: patientMedicationId,
            patient_id: patientId,
          },
        });
      if (!ownedMedication)
        throw new NotFoundException('Patient medication not found');
      const inventory = await manager
        .createQueryBuilder(MedicationInventory, 'inv')
        .setLock('pessimistic_write')
        .where('inv.patient_medication_id = :id', {
          id: pm.patient_medication_id,
        })
        .getOne();
      if (!inventory) throw new NotFoundException('Inventory not found');

      const eventRepo = manager.getRepository(MedicationInventoryEvent);
      const existing = await eventRepo.findOne({
        where: {
          inventory_id: inventory.inventory_id,
          client_event_id: dto.client_event_id,
        },
      });
      if (existing) {
        const expectedEventType =
          dto.event_type === MedicationInventoryClientEventType.PACKAGE_ADDED
            ? MedicationInventoryEventType.PACKAGE_ADDED
            : MedicationInventoryEventType.MANUAL_ADJUSTMENT;
        const samePayload =
          existing.event_type === expectedEventType &&
          existing.created_by_user_id === actorUserId &&
          (existing.note ?? null) === (dto.note?.trim() || null) &&
          (dto.event_type === MedicationInventoryClientEventType.PACKAGE_ADDED
            ? existing.quantity_delta === packageDelta
            : existing.resulting_remaining_count ===
                dto.target_remaining_count &&
              (dto.expected_remaining_count === undefined ||
                dto.expected_remaining_count ===
                  existing.resulting_remaining_count -
                    existing.quantity_delta));
        if (!samePayload) {
          throw new ConflictException(
            'client_event_id already belongs to a different inventory event',
          );
        }
        return { inventory, event: existing, replayed: true };
      }

      let quantityDelta: number;
      if (dto.event_type === MedicationInventoryClientEventType.PACKAGE_ADDED) {
        quantityDelta = packageDelta as number;
        inventory.initial_count += quantityDelta;
        inventory.remaining_count += quantityDelta;
      } else {
        if (
          dto.expected_remaining_count !== undefined &&
          inventory.remaining_count !== dto.expected_remaining_count
        ) {
          throw new ConflictException(
            'Medication inventory changed since this correction was prepared',
          );
        }
        const target = dto.target_remaining_count as number;
        quantityDelta = target - inventory.remaining_count;
        if (quantityDelta === 0) {
          throw new BadRequestException(
            'Manual adjustment target already equals the current inventory count',
          );
        }
        inventory.remaining_count = target;
        if (target > inventory.initial_count) {
          inventory.initial_count = target;
        }
      }

      inventory.last_updated_count = new Date();
      const savedInventory = await manager.save(inventory);
      const event = await eventRepo.save(
        eventRepo.create({
          inventory_id: savedInventory.inventory_id,
          patient_medication_id: pm.patient_medication_id,
          client_event_id: dto.client_event_id,
          event_type:
            dto.event_type === MedicationInventoryClientEventType.PACKAGE_ADDED
              ? MedicationInventoryEventType.PACKAGE_ADDED
              : MedicationInventoryEventType.MANUAL_ADJUSTMENT,
          quantity_delta: quantityDelta,
          resulting_remaining_count: savedInventory.remaining_count,
          note: dto.note?.trim() || null,
          created_by_user_id: actorUserId ?? null,
        }),
      );
      await this.handleRefillState(savedInventory, patientId, manager);
      await this.audit.log({
        entityType: 'medication_inventory',
        entityId: savedInventory.inventory_id,
        action: 'medication_inventory.event_applied',
        userId: actorUserId,
        result: 'success',
        payload: {
          patient_id: patientId,
          patient_medication_id: patientMedicationId,
          event_id: event.event_id,
          event_type: event.event_type,
        },
        entityManager: manager,
      });
      return { inventory: savedInventory, event, replayed: false };
    });
    return result;
  }

  private async handleRefillState(
    inventory: MedicationInventory,
    patientId: string,
    manager?: EntityManager,
  ) {
    const activeReminder = manager
      ? await this.reminderCore.findActiveReminder(
          'medication_refill',
          inventory.inventory_id,
          manager,
        )
      : await this.reminderCore.findActiveReminder(
          'medication_refill',
          inventory.inventory_id,
        );

    const shouldTrigger =
      inventory.refill_reminder_enabled !== false &&
      inventory.remaining_count <= inventory.refill_threshold;

    if (shouldTrigger) {
      if (activeReminder) {
        return;
      }

      await this.createRefillReminder(inventory, patientId, manager);
      return;
    }

    if (activeReminder) {
      await this.cancelExistingRefillReminder(inventory, manager);
    }
  }

  private async createRefillReminder(
    inventory: MedicationInventory,
    patientId: string,
    manager?: EntityManager,
  ) {
    const dto = {
      patient_id: patientId,
      entity_type: 'medication_refill',
      entity_id: inventory.inventory_id,
      timezone: 'UTC',
      schedule_config: { type: 'once' },
    };
    if (manager) await this.reminderCore.createReminder(dto, manager);
    else await this.reminderCore.createReminder(dto);
  }

  private async cancelExistingRefillReminder(
    inventory: MedicationInventory,
    manager?: EntityManager,
  ) {
    if (manager)
      await this.reminderCore.cancelReminderByEntity(
        'medication_refill',
        inventory.inventory_id,
        manager,
      );
    else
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
    // Zero is a real stock state (tracking can start while out of stock);
    // the wizard's frozen ">= 0" rule is the product contract here.
    if (!Number.isInteger(initialCount) || initialCount < 0) {
      throw new BadRequestException(
        'initial_count must be a non-negative integer',
      );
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
      // The threshold is a warning level, not a subset of the registered
      // stock: warning at 30 while 10 are on hand (more are usually bought
      // later) is a legitimate configuration, so it is not bounded by
      // initialCount. remaining_count stays bounded because remaining units
      // are by definition a subset of the units ever registered.
      if (!Number.isInteger(refillThreshold) || refillThreshold < 0) {
        throw new BadRequestException(
          'refill_threshold must be a non-negative integer',
        );
      }
    }
  }
}
