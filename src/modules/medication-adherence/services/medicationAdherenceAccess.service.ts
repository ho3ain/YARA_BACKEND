import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { PatientMedication } from '../../../entities/medication/patient-medication.entity';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { CaregiverPermission } from '../../userProfile/enums/caregiver-permission.enum';
import { PatientAccessService } from '../../userProfile/services/patientAccess.service';

@Injectable()
export class MedicationAdherenceAccessService {
  constructor(
    @InjectRepository(PatientMedication)
    private readonly patientMedicationRepo: Repository<PatientMedication>,
    private readonly patientAccess: PatientAccessService,
  ) {}

  async ensureReadAccess(
    actor: AuthenticatedUser,
    patientMedicationId: string,
  ) {
    const patientMedication = await this.patientMedicationRepo.findOne({
      where: { patient_medication_id: patientMedicationId },
      select: ['patient_medication_id', 'patient_id'],
    });
    if (!patientMedication) {
      throw new NotFoundException('Patient medication not found');
    }

    await this.patientAccess.resolvePatientForActor(
      actor,
      patientMedication.patient_id,
      CaregiverPermission.VIEW_MEDICATIONS,
    );
    return patientMedication;
  }
}
