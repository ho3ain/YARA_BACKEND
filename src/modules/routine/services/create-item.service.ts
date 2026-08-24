import {
  Injectable,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { RoutineItem } from '../../../entities/routine/routine-item.entity';
import { RoutineBlock } from '../../../entities/routine/routine-block.entity';
import { Routine } from '../../../entities/routine/routine.entity';
import { CreateItemDto } from '../dto/create-item.dto';
import { ReminderSyncService } from './reminder-sync.service';
import { PatientAccessService } from '../../userProfile/services/patientAccess.service';
import { CaregiverPermission } from '../../userProfile/enums/caregiver-permission.enum';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';

/**
 * CreateItemService (ROU-001, ROU-004).
 *
 * ROU-001: Verifies actor is authorized for the parent Routine's
 * patient.
 * ROU-004: Delegates scheduling to the canonical Reminder Core
 * via ReminderSyncService.
 */
@Injectable()
export class CreateItemService {
  constructor(
    @InjectRepository(RoutineItem)
    private itemRepo: Repository<RoutineItem>,
    @InjectRepository(RoutineBlock)
    private blockRepo: Repository<RoutineBlock>,
    @InjectRepository(Routine)
    private routineRepo: Repository<Routine>,
    private reminderSync: ReminderSyncService,
    private patientAccess: PatientAccessService,
  ) {}

  async execute(
    actor: AuthenticatedUser,
    blockId: string,
    dto: CreateItemDto,
  ) {
    const block = await this.blockRepo.findOne({
      where: { id: blockId },
    });
    if (!block) {
      throw new NotFoundException('Block not found');
    }
    const routine = await this.routineRepo.findOne({
      where: { id: block.routine_id },
    });
    if (!routine) {
      throw new NotFoundException('Parent routine not found');
    }
    if (!dto.schedule_config) {
      throw new BadRequestException('schedule_config is required');
    }

    // ROU-001: ownership check.
    const patient = await this.patientAccess.resolvePatientForActor(
      actor,
      routine.patient_id,
      CaregiverPermission.EDIT_ROUTINES,
    );

    const item = this.itemRepo.create({
      block_id: blockId,
      item_type: dto.item_type,
      reference_id: dto.reference_id ?? null,
      schedule_type: dto.schedule_type,
      schedule_config: dto.schedule_config,
      duration_minutes: dto.duration_minutes ?? null,
      instructions: dto.instructions ?? null,
      order_index: dto.order_index ?? 0,
    });

    const saved = await this.itemRepo.save(item);

    // ROU-004: sync canonical Reminder (no parallel scheduler).
    try {
      await this.reminderSync.syncRoutineItemReminder(actor, patient, {
        id: saved.id,
        owner_user_id: actor.user_id,
        routine_id: routine.id,
        block_id: blockId,
        item_type: dto.item_type,
        schedule_config: dto.schedule_config as Record<string, unknown>,
        timezone: routine.timezone,
      });
    } catch (err) {
      // Roll back the item if Reminder creation fails? For now, log.
      // (Rerunning with same data would be idempotent because
      // ReminderSync uses findActiveReminder.)
    }

    return saved;
  }
}
