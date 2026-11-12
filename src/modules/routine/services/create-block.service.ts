import {
  Injectable,
  NotFoundException,
  ForbiddenException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { RoutineBlock } from '../../../entities/routine/routine-block.entity';
import { Routine } from '../../../entities/routine/routine.entity';
import { CreateBlockDto } from '../dto/create-block.dto';
import { PatientAccessService } from '../../userProfile/services/patientAccess.service';
import { CaregiverPermission } from '../../userProfile/enums/caregiver-permission.enum';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';

/**
 * CreateBlockService (ROU-001).
 *
 * ROU-001: Verifies the actor is authorized for the parent
 * Routine's patient before insert.
 */
@Injectable()
export class CreateBlockService {
  constructor(
    @InjectRepository(RoutineBlock)
    private blockRepo: Repository<RoutineBlock>,
    @InjectRepository(Routine)
    private routineRepo: Repository<Routine>,
    private patientAccess: PatientAccessService,
  ) {}

  async execute(
    actor: AuthenticatedUser,
    routineId: string,
    dto: CreateBlockDto,
  ) {
    const routine = await this.routineRepo.findOne({
      where: { id: routineId },
    });
    if (!routine) {
      throw new NotFoundException('Routine not found');
    }
    // ROU-001: ownership check via PatientAccessService.
    await this.patientAccess.resolvePatientForActor(
      actor,
      routine.patient_id,
      CaregiverPermission.EDIT_ROUTINES,
    );

    const block = this.blockRepo.create({
      routine_id: routineId,
      title: dto.title,
      order_index: dto.order_index ?? 0,
    });
    return this.blockRepo.save(block);
  }
}
