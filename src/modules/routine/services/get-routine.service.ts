import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { Routine } from '../../../entities/routine/routine.entity';
import { PatientAccessService } from '../../userProfile/services/patientAccess.service';
import { CaregiverPermission } from '../../userProfile/enums/caregiver-permission.enum';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';

/**
 * GetRoutineService (ROU-001).
 *
 * ROU-001: Read access is gated through `PatientAccessService` to
 * enforce the canonical Actor/Patient/Permission contract.
 */
@Injectable()
export class GetRoutineService {
  constructor(
    @InjectRepository(Routine)
    private repo: Repository<Routine>,
    private patientAccess: PatientAccessService,
  ) {}

  async execute(actor: AuthenticatedUser, id: string) {
    const routine = await this.repo.findOne({
      where: { id },
      relations: { blocks: true },
    });
    if (!routine) {
      throw new NotFoundException('Routine not found');
    }
    // ROU-001: ownership/permission check.
    await this.patientAccess.resolvePatientForActor(
      actor,
      routine.patient_id,
      CaregiverPermission.VIEW_ROUTINES,
    );
    return routine;
  }
}
