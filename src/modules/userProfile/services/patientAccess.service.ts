import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, IsNull, Repository } from 'typeorm';
import { User } from '../../../entities/auth/user.entity';
import { Connection } from '../../../modules/connection/entities/connection.entity';
import { ConnectionStatus } from '../../../modules/connection/enums/connection-status.enum';
import { ConnectionType } from '../../../modules/connection/enums/connection-type.enum';
import { Patient } from '../../../entities/user-profiles/patient.entity';
import { Caregiver } from '../../../entities/user-profiles/caregiver.entity';
import { RelationshipConsent } from '../../consents/entities/relationship-consent.entity';
import { CURRENT_POLICY_VERSION } from '../../consents/consent.policy';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import {
  CaregiverPermission,
  hasCaregiverPermission,
} from '../enums/caregiver-permission.enum';
import { UserRole } from '../../auth/enums/user-role.enum';
import {
  AuthorizationPolicyService,
  HealthViewRequest,
} from '../../authorization/services/authorization-policy.service';
import { HealthAccessLevel } from '../../authorization/health-access-level';
import { AuditService } from '../../audit/services/audit.service';

/**
 * PatientAccessService — resolves the Health Subject (patient) for an
 * authenticated Actor and enforces caregiver/relationship authorization.
 *
 * Source of Truth: `Connection` (connection_type = 'caregiver').
 * Legacy `PatientCaregiver` is a compatibility projection, never an authorization fallback.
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
    @InjectRepository(RelationshipConsent)
    private readonly relationshipConsentRepo: Repository<RelationshipConsent>,
    @InjectRepository(Patient)
    private readonly patientRepo: Repository<Patient>,
    @InjectRepository(Caregiver)
    private readonly caregiverRepo: Repository<Caregiver>,
    private readonly healthPolicy: AuthorizationPolicyService,
    private readonly audit: AuditService,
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
    if (
      !requestedPatientId ||
      requestedPatientId === 'undefined' ||
      requestedPatientId === ':value' ||
      requestedPatientId === ''
    ) {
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

    let patient = await this.patientRepo.findOne({
      where: { patient_id: requestedPatientId },
    });
    if (!patient) {
      patient = await this.patientRepo.findOne({
        where: { user_id: requestedPatientId },
      });
    }
    if (!patient && actor.user_id === requestedPatientId) {
      patient = await this.patientRepo.findOne({
        where: { user_id: actor.user_id },
      });
    }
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
    try {
      const caregiver = await this.caregiverRepo.findOne({
        where: { user_id: actor.user_id },
      });
      if (!caregiver) {
        throw new ForbiddenException({
          error_code: 'SUBJECT_ACCESS_DENIED',
          message: 'Actor has no access to this patient',
          retryable: false,
        });
      }
      const relationship = await this.ensureCaregiverLinked(
        patient.patient_id,
        caregiver.caregiver_id,
        actor.user_id,
      );
      if (requiredPermission)
        this.assertPermission(relationship, requiredPermission);
      return patient;
    } catch (error) {
      if (error instanceof ForbiddenException) {
        const response = error.getResponse();
        const code =
          typeof response === 'object' && 'error_code' in response
            ? String(response.error_code)
            : 'SUBJECT_ACCESS_DENIED';
        await this.audit.log({
          entityType: 'patient',
          entityId: patient.patient_id,
          action: 'caregiver.access_denied',
          userId: actor.user_id,
          payload: { reason: code, permission: requiredPermission ?? null },
        });
      }
      throw error;
    }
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
    relationship: {
      permissions: string[] | null;
      consented_permissions?: string[] | null;
    },
    permission: CaregiverPermission,
  ): void {
    if (
      hasCaregiverPermission(relationship.permissions, permission) &&
      hasCaregiverPermission(relationship.consented_permissions, permission)
    )
      return;

    throw new ForbiddenException({
      error_code: 'PERMISSION_REVOKED',
      message: `Missing permission: ${permission}`,
      retryable: false,
    });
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

  async ensureCaregiverLinked(
    patient_id: string,
    caregiver_id: string,
    actorUserId?: string,
  ) {
    const relation = await this.getActiveRelationship(
      patient_id,
      caregiver_id,
      actorUserId,
    );
    if (!relation) {
      throw new ForbiddenException({
        error_code: 'SUBJECT_ACCESS_DENIED',
        message: 'Caregiver not linked to patient',
        retryable: false,
      });
    }
    return relation;
  }

  /** The current relationship must match BOTH actor identities and subject.
   * A revoked, expired, missing, or stale Connection is always a denial;
   * the legacy compatibility projection cannot grant access. */
  private async getActiveRelationship(
    patient_id: string,
    caregiver_id: string,
    actorUserId?: string,
  ): Promise<{
    permissions: string[] | null;
    consented_permissions: string[];
  } | null> {
    const caregiver = actorUserId
      ? { user_id: actorUserId }
      : await this.caregiverRepo.findOne({ where: { caregiver_id } });
    if (!caregiver) return null;

    const activeMatches = await this.connectionRepo.find({
      where: {
        requester_person_id: patient_id,
        target_person_id: patient_id,
        acceptor_person_id: caregiver_id,
        acceptor_account_id: caregiver.user_id,
        connection_type: ConnectionType.CAREGIVER,
        status: ConnectionStatus.ACTIVE,
      },
    });
    // Q15: duplicate ACTIVE relationships are a data-integrity ambiguity.
    // Block access (never silently pick one) until reconciled through an
    // auditable correction; the partial unique index should already prevent
    // this state, so reaching it means legacy/duplicated data exists.
    if (activeMatches.length > 1) {
      throw new ForbiddenException({
        error_code: 'RELATIONSHIP_AMBIGUOUS',
        message: 'Caregiver relationship is ambiguous',
        retryable: false,
      });
    }
    const conn = activeMatches[0] ?? null;
    if (conn && conn.isActive()) {
      const patient = await this.patientRepo.findOne({ where: { patient_id } });
      const consent = patient?.user_id
        ? await this.relationshipConsentRepo.findOne({
            where: {
              relationship_id: conn.id,
              subject_user_id: patient.user_id,
              actor_user_id: caregiver.user_id,
              status: 'granted',
              revoked_at: IsNull(),
              policy_version: CURRENT_POLICY_VERSION,
            },
          })
        : null;
      if (!consent) {
        throw new ForbiddenException({
          error_code: 'CONSENT_WITHDRAWN',
          message: 'Current relationship consent is required',
          retryable: false,
        });
      }
      return {
        permissions: conn.permissions,
        consented_permissions: consent.permission_snapshot,
      };
    }

    // Do not consult the legacy projection. Report permanent revocation and
    // expiry distinctly so queued clients can discard rather than retry.
    const latest =
      conn ??
      (await this.connectionRepo.findOne({
        where: {
          requester_person_id: patient_id,
          target_person_id: patient_id,
          acceptor_person_id: caregiver_id,
          acceptor_account_id: caregiver.user_id,
          connection_type: ConnectionType.CAREGIVER,
        },
        order: { updated_at: 'DESC' },
      }));
    if (latest) {
      const expired =
        latest.status === ConnectionStatus.ACTIVE &&
        !latest.revoked_at &&
        !!latest.expires_at &&
        latest.expires_at.getTime() <= Date.now();
      throw new ForbiddenException({
        error_code: expired ? 'RELATIONSHIP_EXPIRED' : 'RELATIONSHIP_REVOKED',
        message: 'Caregiver relationship is not active',
        retryable: false,
      });
    }
    return null;
  }

  /** Recheck and lock the live caregiver relationship inside a clinical
   * write's transaction. A concurrent UPDATE/revoke must wait until this write
   * commits; when revoke wins first the queued write is denied. */
  async lockCurrentCaregiverAccess(
    manager: EntityManager,
    patientId: string,
    actorUserId: string,
    requiredPermission: CaregiverPermission,
  ): Promise<'patient' | 'caregiver'> {
    return this.lockCurrentRelationship(
      manager,
      patientId,
      actorUserId,
      requiredPermission,
    );
  }

  /** Membership-only boundary for a named handover recipient's response.
   * It grants no clinical read/manage permission. Kept separate from the
   * operation-specific method so its required permission cannot be omitted. */
  async lockCurrentCaregiverMembership(
    manager: EntityManager,
    patientId: string,
    actorUserId: string,
  ): Promise<'patient' | 'caregiver'> {
    return this.lockCurrentRelationship(manager, patientId, actorUserId);
  }

  private async lockCurrentRelationship(
    manager: EntityManager,
    patientId: string,
    actorUserId: string,
    requiredPermission?: CaregiverPermission,
  ): Promise<'patient' | 'caregiver'> {
    // Lock the live account too: a pre-existing JWT or caregiver profile is
    // not authority after suspension/revocation of the underlying account.
    const account = await manager.getRepository(User).findOne({
      where: { user_id: actorUserId, status: 'active' },
      lock: { mode: 'pessimistic_read' },
    });
    if (!account) {
      throw new ForbiddenException({
        error_code: 'ACCOUNT_NOT_ACTIVE',
        message: 'Active account required',
        retryable: false,
      });
    }
    const patient = await manager.getRepository(Patient).findOne({
      where: { patient_id: patientId },
    });
    if (!patient) throw new NotFoundException('Patient not found');
    if (patient.user_id === actorUserId) return 'patient';

    const caregiver = await manager.getRepository(Caregiver).findOne({
      where: { user_id: actorUserId },
    });
    if (!caregiver) {
      throw new ForbiddenException({
        error_code: 'SUBJECT_ACCESS_DENIED',
        message: 'Actor has no access to this patient',
        retryable: false,
      });
    }
    const identity = {
      requester_person_id: patientId,
      target_person_id: patientId,
      acceptor_account_id: actorUserId,
      acceptor_person_id: caregiver.caregiver_id,
      connection_type: ConnectionType.CAREGIVER,
    };
    const repo = manager.getRepository(Connection);
    const active = await repo.find({
      where: { ...identity, status: ConnectionStatus.ACTIVE },
      order: { updated_at: 'DESC' },
      lock: { mode: 'pessimistic_read' },
      take: 2,
    });
    if (active.length > 1) {
      throw new ForbiddenException({
        error_code: 'RELATIONSHIP_AMBIGUOUS',
        message: 'Caregiver relationship is ambiguous',
        retryable: false,
      });
    }
    const conn =
      active[0] ??
      (await repo.findOne({
        where: identity,
        order: { updated_at: 'DESC' },
        lock: { mode: 'pessimistic_read' },
      }));
    if (!conn || !conn.isActive()) {
      const expired =
        conn?.status === ConnectionStatus.ACTIVE &&
        !conn.revoked_at &&
        !!conn.expires_at &&
        conn.expires_at.getTime() <= Date.now();
      throw new ForbiddenException({
        error_code: !conn
          ? 'SUBJECT_ACCESS_DENIED'
          : expired
            ? 'RELATIONSHIP_EXPIRED'
            : 'RELATIONSHIP_REVOKED',
        message: 'Caregiver relationship is not active',
        retryable: false,
      });
    }
    const consent = patient.user_id
      ? await manager.getRepository(RelationshipConsent).findOne({
          where: {
            relationship_id: conn.id,
            subject_user_id: patient.user_id,
            actor_user_id: actorUserId,
            status: 'granted',
            revoked_at: IsNull(),
            policy_version: CURRENT_POLICY_VERSION,
          },
          lock: { mode: 'pessimistic_read' },
        })
      : null;
    if (!consent) {
      throw new ForbiddenException({
        error_code: 'CONSENT_WITHDRAWN',
        message: 'Current relationship consent is required',
        retryable: false,
      });
    }
    // Consent-lock acquisition can wait. Do not authorize an expiry that
    // elapsed while the transaction waited for the current consent row.
    if (!conn.isActive()) {
      throw new ForbiddenException({
        error_code: 'RELATIONSHIP_EXPIRED',
        message: 'Caregiver relationship expired',
        retryable: false,
      });
    }
    if (requiredPermission) {
      this.assertPermission(
        {
          permissions: conn.permissions,
          consented_permissions: consent.permission_snapshot,
        },
        requiredPermission,
      );
    }
    return 'caregiver';
  }
}
