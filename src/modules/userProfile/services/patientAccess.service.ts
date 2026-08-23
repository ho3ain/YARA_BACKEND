import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Repository } from 'typeorm';
import { PatientCaregiver } from '../../../entities/user-profiles/patient-caregiver.entity';
import { Patient } from '../../../entities/user-profiles/patient.entity';
import { Caregiver } from '../../../entities/user-profiles/caregiver.entity';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import {
  CaregiverPermission,
  normalizeCaregiverPermission,
} from '../enums/caregiver-permission.enum';

@Injectable()
export class PatientAccessService {
  constructor(
    @InjectRepository(PatientCaregiver)
    private readonly relationRepo: Repository<PatientCaregiver>,
    @InjectRepository(Patient)
    private readonly patientRepo: Repository<Patient>,
    @InjectRepository(Caregiver)
    private readonly caregiverRepo: Repository<Caregiver>,
  ) {}

  /**
   * Resolves the Patient/Health Subject independently from the authenticated
   * actor. Without an explicit patient ID, the actor's linked self Patient is
   * selected. A different Patient requires an active caregiver relationship.
   */
  async resolvePatientForActor(
    actor: AuthenticatedUser,
    requestedPatientId?: string,
    requiredPermission?: CaregiverPermission,
  ): Promise<Patient> {
    if (!requestedPatientId) {
      const selfPatient = await this.patientRepo.findOne({
        where: { user_id: actor.user_id },
      });
      if (!selfPatient) {
        throw new NotFoundException('Self patient profile not found');
      }
      return selfPatient;
    }

    const patient = await this.patientRepo.findOne({
      where: { patient_id: requestedPatientId },
    });
    if (!patient) throw new NotFoundException('Patient not found');

    if (patient.user_id === actor.user_id) return patient;

    const caregiver = await this.caregiverRepo.findOne({
      where: { user_id: actor.user_id },
    });
    if (!caregiver) {
      throw new ForbiddenException('Actor has no access to this patient');
    }

    const relationship = await this.ensureCaregiverLinked(
      patient.patient_id,
      caregiver.caregiver_id,
    );

    if (requiredPermission) {
      this.assertPermission(relationship, requiredPermission);
    }

    return patient;
  }

  async resolvePatientIdForActor(
    actor: AuthenticatedUser,
    requestedPatientId?: string,
    requiredPermission?: CaregiverPermission,
  ): Promise<string> {
    const patient = await this.resolvePatientForActor(
      actor,
      requestedPatientId,
      requiredPermission,
    );
    return patient.patient_id;
  }

  private assertPermission(
    relationship: PatientCaregiver,
    permission: CaregiverPermission,
  ): void {
    const permissions = (relationship.permissions ?? [])
      .map(normalizeCaregiverPermission)
      .filter((value): value is CaregiverPermission => value !== null);

    if (!permissions.includes(permission)) {
      throw new ForbiddenException(`Missing permission: ${permission}`);
    }
  }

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

    this.assertPermission(relation, permission);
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
