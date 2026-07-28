import { Injectable, ForbiddenException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { PatientCaregiver } from 'src/entities/user-profiles/patient-caregiver.entity';
import { Repository, IsNull } from 'typeorm';

@Injectable()
export class CaregiverAccessService {
  constructor(
    @InjectRepository(PatientCaregiver)
    private readonly repo: Repository<PatientCaregiver>,
  ) {}

  async assertAccess(caregiverId: string, patientId: string) {
    const exists = await this.repo.exist({
      where: {
        caregiver_id: caregiverId,
        patient_id: patientId,
        deleted_at: IsNull(),
      },
    });

    if (!exists) {
      throw new ForbiddenException('No access to patient');
    }
  }
}
