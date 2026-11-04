import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { PatientMedication } from '../../../entities/medication/patient-medication.entity';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { CaregiverPermission } from '../../userProfile/enums/caregiver-permission.enum';
import { PatientAccessService } from '../../userProfile/services/patientAccess.service';
import { RlsContextService } from '../../security/services/rls-context.service';

@Injectable()
export class MedicationAdherenceAccessService {
  constructor(
    @InjectRepository(PatientMedication)
    private readonly patientMedicationRepo: Repository<PatientMedication>,
    private readonly patientAccess: PatientAccessService,
    private readonly rls: RlsContextService,
  ) {}

  async ensureReadAccess(
    actor: AuthenticatedUser,
    patientMedicationId: string,
  ) {
    // `medication.patient_medications` is RLS-protected: resolve the row inside
    // the caller's actor-bound transaction, otherwise the lookup would silently
    // return "not found" for a legitimate reader.
    const patientMedication = await this.rls.withActor((manager) =>
      manager.getRepository(PatientMedication).findOne({
        where: { patient_medication_id: patientMedicationId },
        select: ['patient_medication_id', 'patient_id'],
      }),
    );
    if (!patientMedication) {
      throw new NotFoundException('Patient medication not found');
    }

    await this.patientAccess.resolvePatientForActor(
      actor,
      patientMedication.patient_id,
      CaregiverPermission.VIEW_ADHERENCE,
    );
    return patientMedication;
  }
}
