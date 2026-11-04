import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { Routine } from '../../../entities/routine/routine.entity';
import { CreateRoutineDto } from '../dto/create-routine.dto';
import { RoutineStatus } from '../enums/routine-status.enum';
import { PatientAccessService } from '../../userProfile/services/patientAccess.service';
import { CaregiverPermission } from '../../userProfile/enums/caregiver-permission.enum';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';

/**
 * CreateRoutineService (ROU-001).
 *
 * ROU-001: Routine ownership is canonical.
 *   - `owner_user_id` (Actor) is `actor.user_id`.
 *   - `patient_id` (Subject) is resolved by `PatientAccessService`.
 *
 * Self access: `actor.user_id == patient.user_id`.
 * Managed access: canonical `Connection`, current consent and required permission.
 * The legacy `recipient_id` field is preserved as nullable and
 * mirrors `patient_id` for backfill.
 */
@Injectable()
export class CreateRoutineService {
  constructor(
    @InjectRepository(Routine)
    private routineRepo: Repository<Routine>,
    private patientAccess: PatientAccessService,
  ) {}

  async execute(actor: AuthenticatedUser, dto: CreateRoutineDto) {
    // ROU-001: resolve Patient via canonical access service.
    const patient = await this.patientAccess.resolvePatientForActor(
      actor,
      dto.patient_id,
      CaregiverPermission.EDIT_ROUTINES,
    );

    const routine = this.routineRepo.create({
      owner_user_id: actor.user_id,
      patient_id: patient.patient_id,
      recipient_id: patient.patient_id, // legacy mirror
      title: dto.title,
      description: dto.description ?? null,
      start_date: dto.start_date ? new Date(dto.start_date) : null,
      end_date: dto.end_date ? new Date(dto.end_date) : null,
      timezone: dto.timezone ?? patient.timezone ?? 'UTC',
      is_template: dto.is_template ?? false,
      status: RoutineStatus.DRAFT,
    });

    return this.routineRepo.save(routine);
  }
}
