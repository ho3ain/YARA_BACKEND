import { ProviderAuthorityService } from '../../security/services/provider-authority.service';
import { ForbiddenException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { Connection } from '../../connection/entities/connection.entity';
import { ConnectionStatus } from '../../connection/enums/connection-status.enum';
import { ConnectionType } from '../../connection/enums/connection-type.enum';
import { AuditService } from '../../audit/services/audit.service';
import { Doctor } from '../../../entities/user-profiles/doctor.entity';
import { User } from '../../../entities/auth/user.entity';
import { UserRole } from '../../auth/enums/user-role.enum';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { CaregiverPermission } from '../../userProfile/enums/caregiver-permission.enum';
import {
  HealthAccessLevel,
  SENSITIVE_LEVEL_FLOOR,
} from '../health-access-level';

/** The stable machine-readable code carried in the 403 envelope. */
export const HEALTH_ACCESS_DENIED_CODE = 'HEALTH_ACCESS_DENIED';

export interface HealthViewRequest {
  actor: AuthenticatedUser;
  /** The Health Subject (patient) whose data the actor wants to see. */
  targetPatientId: string;
  level: HealthAccessLevel;
  /** WHY the actor needs this view — mandatory for L2+ (fail closed). */
  reason?: string;
  /** The caregiver-style permission the endpoint exposes (least privilege). */
  requiredPermission?: CaregiverPermission;
  correlationId?: string;
  /**
   * OPS-081 — OPTIONAL relationship-type pin. When set, the active
   * connection must ALSO be of this type. This TIGHTENS the decision (the
   * doctor workspace must match `connection_type='doctor'`, never a
   * caregiver connection); when omitted the behavior is EXACTLY the
   * pre-OPS-081 semantics (any active connection type).
   */
  connectionType?: ConnectionType;
}

export interface HealthViewDecision {
  allowed: boolean;
  reasonCode: string;
}

/**
 * OPS-015 — THE single place a clinical (patient-data) view is decided.
 *
 * Locked model: ROLES grant the capability to be here at all, RELATIONSHIPS
 * bound what is visible. There is no "see everything" fallback — not for
 * admin (a signed OPS-004 decision), not for staff, not for any future role.
 *
 * Decision order (fail closed):
 *   1. missing target            → denied MISSING_TARGET
 *   2. L2+ without a reason      → denied MISSING_ACCESS_REASON
 *   3. active connection from the
 *      actor to the patient      → allowed ACTIVE_CONNECTION
 *      (when the caller declares the endpoint's exposed caregiver-style
 *       permission, the connection must actually include it)
 *   4. anything else             → denied NO_ACTIVE_CONNECTION
 *
 * `requireView` evaluates AND view-audits — every decision on a patient-data
 * path writes a `health.view` record (actor, target, level, reason, result,
 * reason code, correlation id), allowed or denied. A denied view is a 403
 * with a stable envelope code, never a silent empty read.
 */
@Injectable()
export class AuthorizationPolicyService {
  constructor(
    @InjectRepository(Connection)
    private readonly connections: Repository<Connection>,
    private readonly audit: AuditService,
    @InjectRepository(Doctor)
    private readonly doctors: Repository<Doctor>,
    @InjectRepository(User)
    private readonly users: Repository<User>,
    private readonly providerAuthority: ProviderAuthorityService,
  ) {}

  async canView(params: HealthViewRequest): Promise<HealthViewDecision> {
    if (!params.targetPatientId) {
      return { allowed: false, reasonCode: 'MISSING_TARGET' };
    }

    if (params.level >= SENSITIVE_LEVEL_FLOOR && !params.reason?.trim()) {
      return { allowed: false, reasonCode: 'MISSING_ACCESS_REASON' };
    }

    // F-001: alternate patient-data routes reach this shared boundary without
    // doctor workspace guards. Re-read canonical state here too; an old active
    // relationship and a stale JWT are not professional approval.
    if (params.actor.role === UserRole.DOCTOR) {
      const account = await this.users.findOne({
        where: { user_id: params.actor.user_id },
      });
      const doctor = await this.doctors.findOne({
        where: { user_id: params.actor.user_id },
      });
      if (
        account?.status !== 'active' ||
        account.role !== UserRole.DOCTOR ||
        !doctor ||
        !(await this.providerAuthority.isEligible(params.actor.user_id))
      ) {
        return {
          allowed: false,
          reasonCode: 'PROFESSIONAL_VERIFICATION_REQUIRED',
        };
      }
    }
    const matches = await this.findActiveConnections(
      params.actor.user_id,
      params.targetPatientId,
      params.actor.role === UserRole.DOCTOR
        ? ConnectionType.DOCTOR
        : params.connectionType,
    );
    if (matches.length === 0) {
      return { allowed: false, reasonCode: 'NO_ACTIVE_CONNECTION' };
    }
    // Q15 (report-first reconciliation): duplicate ACTIVE relationships for
    // the same actor↔subject pair are a data-integrity ambiguity. Access is
    // BLOCKED — never resolved by silently picking one row — until the
    // duplication is reconciled through an auditable correction. The denial
    // is view-audited by requireView like every other decision.
    if (matches.length > 1) {
      return { allowed: false, reasonCode: 'AMBIGUOUS_RELATIONSHIP' };
    }
    const connection = matches[0];

    // G-01/G-06: Check relationship is truly active (not revoked, not expired)
    if (!connection.isActive()) {
      const reason = connection.revoked_at
        ? 'CONNECTION_REVOKED'
        : connection.expires_at && connection.expires_at < new Date()
          ? 'CONNECTION_EXPIRED'
          : 'CONNECTION_INACTIVE';
      return { allowed: false, reasonCode: reason };
    }

    if (
      params.requiredPermission &&
      !connection.permissions.includes(params.requiredPermission)
    ) {
      return { allowed: false, reasonCode: 'PERMISSION_NOT_GRANTED' };
    }

    return { allowed: true, reasonCode: 'ACTIVE_CONNECTION' };
  }

  async requireView(params: HealthViewRequest): Promise<HealthViewDecision> {
    const decision = await this.canView(params);

    await this.audit.log({
      entityType: 'health_access',
      entityId: params.targetPatientId,
      action: 'health.view',
      userId: params.actor.user_id,
      payload: {
        actor_role: params.actor.role,
        level: params.level,
        access_reason: params.reason ?? null,
        result: decision.allowed ? 'allowed' : 'denied',
        reason_code: decision.reasonCode,
        correlation_id: params.correlationId ?? null,
      },
    });

    if (!decision.allowed) {
      throw new ForbiddenException({
        error_code: HEALTH_ACCESS_DENIED_CODE,
        message: "You do not have access to this patient's health data",
        details: { reason_code: decision.reasonCode },
      });
    }

    return decision;
  }

  /**
   * The doctor↔patient relationship lives in the generic connection system:
   * the doctor is the ACCEPTOR (their user account accepted the request),
   * the patient is the request/target person. Revocation flips `status` —
   * this query only ever matches live relationships.
   */
  private findActiveConnections(
    actorUserId: string,
    targetPatientId: string,
    connectionType?: ConnectionType,
  ): Promise<Connection[]> {
    const base = {
      acceptor_account_id: actorUserId,
      status: ConnectionStatus.ACTIVE,
    } as const;
    const where = connectionType
      ? [
          {
            ...base,
            target_person_id: targetPatientId,
            connection_type: connectionType,
          },
          {
            ...base,
            requester_person_id: targetPatientId,
            connection_type: connectionType,
          },
        ]
      : [
          { ...base, target_person_id: targetPatientId },
          { ...base, requester_person_id: targetPatientId },
        ];
    return this.connections.find({ where });
  }

  /**
   * Returns true if a connection row represents a currently active relationship.
   * Checks status, revoked_at, and expires_at (relationship expiration).
   */
  private isConnectionActive(conn: Connection): boolean {
    return conn.isActive();
  }
}
