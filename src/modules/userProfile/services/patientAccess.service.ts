import { Injectable, ForbiddenException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, IsNull } from 'typeorm';
import { PatientCaregiver } from '../../../entities/user-profiles/patient-caregiver.entity';
import { CaregiverPermission } from '../enums/caregiver-permission.enum';

@Injectable()
export class PatientAccessService {
  constructor(
    @InjectRepository(PatientCaregiver)
    private readonly relationRepo: Repository<PatientCaregiver>,
  ) {}

  async ensureCaregiverPermission(
    patient_id: string,
    caregiver_id: string,
    permission: CaregiverPermission,
  ) {
    const relation = await this.relationRepo.findOne({
      where: {
        patient_id,
        caregiver_id,
        deleted_at: IsNull(),
      },
    });

    if (!relation) {
      throw new ForbiddenException('Caregiver does not have access');
    }

    if (!relation.permissions?.includes(permission)) {
      throw new ForbiddenException(`Missing permission: ${permission}`);
    }

    return true;
  }

  async ensureCaregiverLinked(patient_id: string, caregiver_id: string) {
    const relation = await this.relationRepo.findOne({
      where: {
        patient_id,
        caregiver_id,
        deleted_at: IsNull(),
      },
    });

    if (!relation) {
      throw new ForbiddenException('Caregiver not linked to patient');
    }

    return relation;
  }
}
