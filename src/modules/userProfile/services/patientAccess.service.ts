import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Repository } from 'typeorm';
import { Connection } from '../../../modules/connection/entities/connection.entity';
import { ConnectionStatus } from '../../../modules/connection/enums/connection-status.enum';
import { ConnectionType } from '../../../modules/connection/enums/connection-type.enum';
import { Patient } from '../../../entities/user-profiles/patient.entity';
import { Caregiver } from '../../../entities/user-profiles/caregiver.entity';
import { PatientCaregiver } from '../../../entities/user-profiles/patient-caregiver.entity';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import {
  CaregiverPermission,
  normalizeCaregiverPermission,
  impliedViewPermissions,
} from '../enums/caregiver-permission.enum';
import { UserRole } from '../../auth/enums/user-role.enum';
import {
  AuthorizationPolicyService,
  HealthViewRequest,
} from '../../authorization/services/authorization-policy.service';
import { HealthAccessLevel } from '../../authorization/health-access-level';

/**
 * PatientAccessService — resolves the Health Subject (patient) for an
 * authenticated Actor and enforces caregiver/relationship authorization.
 *
 * Source of Truth: `Connection` (connection_type = 'caregiver').
 * Legacy `PatientCaregiver` is used as fallback for V1.0.0-frozen clients.
 *
 * Actor/Subject:
 *   - Actor = authenticated user making the request
 *   • Subject = patient whose data is being accessed (resolved via
 *     patient_id or self-patient)
 */
@Injectable()
export class PatientAccessService {
  constructor(
    @InjectRepository(Connection)
    private readonly connectionRepo: Repository<Connection>,
    @InjectRepository(PatientCaregiver)
    private readonly legacyRelationRepo: Repository<PatientCaregiver>,
    @InjectRepository(Patient)
    private readonly patientRepo: Repository<Patient>,
    @InjectRepository(Caregiver)
    private readonly caregiverRepo: Repository<Caregiver>,
    private readonly healthPolicy: AuthorizationPolicyService,
  ) {}

  /* ═════════════════════════════════════════════════════════════════════
   * Resolve patient for actor — the central Actor→Subject boundary
   * ═════════════════════════════════════════════════════════════════════ */

  /**
   * Resolves the Patient/Health Subject independently from the authenticated
   * actor. Without an explicit patient ID, the actor's linked self Patient is
   * selected. A different Patient requires an active caregiver relationship.
   *
   * @param actor — the authenticated user (Actor)
   * @param requestedPatientId — optional explicit patient ID (Subject)
   * @param requiredPermission — optional caregiver permission to check
   * @param health — optional health view request (for L2+ sensitive access)
   */
  async resolvePatientForActor(
    actor: AuthenticatedUser,
    requestedPatientId?: string,
    requiredPermission?: CaregiverPermission,
    health?: Omit<HealthViewRequest, 'actor' | 'targetPatientId'>,
  ): Promise<Patient> {
    if (!requestedPatientId) {
      const selfPatient = await this.patientRepo.findOne({
        where: { user_id: actor.user_id },
      });
      if (!selfPatient) {
        throw new NotFoundException({
          error_code: 'PATIENT_PROFILE_REQUIRED',
          message: 'Self patient profile not found',
        });
      }
      return selfPatient;
    }

    const patient = await this.patientRepo.findOne({
      where: { patient_id: requestedPatientId },
    });
    if (!patient) throw new NotFoundException('Patient not found');

    if (patient.user_id === actor.user_id) return patient;

    // OPS-015 — doctor branch: roles grant entry surface, relationship decides visibility.
    if (actor.role === UserRole.DOCTOR) {
      await this.healthPolicy.requireView({
        actor,
        targetPatientId: patient.patient_id,
        level: health?.level ?? HealthAccessLevel.L2,
        reason: health?.reason,
        requiredPermission,
        correlationId: health?.correlationId,
      });
      return patient;
    }

    // Caregiver (or any non-doctor, non-self actor) accessing another patient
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
      await this.assertPermission(relationship, requiredPermission);
    }

    return patient;
  }

  async resolvePatientIdForActor(
    actor: AuthenticatedUser,
    requestedPatientId?: string,
    requiredPermission?: CaregiverPermission,
    health?: Omit<HealthViewRequest, 'actor' | 'targetPatientId'>,
  ): Promise<string> {
    const patient = await this.resolvePatientForActor(
      actor,
      requestedPatientId,
      requiredPermission,
      health,
    );
    return patient.patient_id;
  }

  /* ═════════════════════════════════════════════════════════════════════
   * Permission assertion on a caregiver→patient relationship
   * ═════════════════════════════════════════════════════════════════════ */

  private assertPermission(
    relationship: { permissions: string[] | null },
    permission: CaregiverPermission,
  ): void {
    const held = (relationship.permissions ?? [])
      .map(normalizeCaregiverPermission)
      .filter((value): value is CaregiverPermission => value !== null);

    // Direct match
    if (held.includes(permission)) return;

    // Implied: MANAGE implies LOG implies VIEW
    const implied = impliedViewPermissions(permission);
    for (const p of implied) {
      if (held.includes(p)) {
        // Check if any held permission implies this one
        for (const heldPerm of held) {
          const heldImplies = impliedViewPermissions(heldPerm);
          if (heldImplies.includes(permission)) return;
        }
      }
    }

    throw new ForbiddenException(`Missing permission: ${permission}`);
  }

  async ensureCaregiverPermission(
    patient_id: string,
    caregiver_id: string,
    permission: CaregiverPermission,
  ) {
    const relation = await this.getActiveRelationship(patient_id, caregiver_id);
    if (!relation) {
      throw new ForbiddenException('Caregiver does not have access');
    }

    this.assertPermission(relation, permission);
    return true;
  }

  async ensureCaregiverLinked(patient_id: string, caregiver_id: string) {
    const relation = await this.getActiveRelationship(patient_id, caregiver_id);
    if (!relation) {
      throw new ForbiddenException('Caregiver not linked to patient');
    }
    return relation;
  }

  /* ═════════════════════════════════════════════════════════════════════
   * Active relationship resolution — Connection Source of Truth
   * ═════════════════════════════════════════════════════════════════════ */

  private async getActiveRelationship(
    patient_id: string,
    caregiver_id: string,
  ): Promise<{ permissions: string[] | null } | null> {
    // Primary: Connection system
    const conn = await this.connectionRepo.findOne({
      where: {
        requester_person_id: patient_id,
        acceptor_person_id: caregiver_id,
        connection_type: ConnectionType.CAREGIVER,
        status: ConnectionStatus.ACTIVE,
      },
    });

    if (conn && conn.isActive()) {
      return { permissions: conn.permissions };
    }

    // Fallback: legacy PatientCaregiver (V1 frozen clients)
    const legacy = await this.legacyRelationRepo.findOne({
      where: {
        patient_id,
        caregiver_id,
        deleted_at: IsNull(),
      },
    });
    if (legacy) {
      return { permissions: legacy.permissions };
    }

    return null;
  }
}
