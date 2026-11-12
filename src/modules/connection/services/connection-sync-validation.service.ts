import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Connection } from '../entities/connection.entity';
import { ConnectionStatus } from '../enums/connection-status.enum';
import { ConnectionType } from '../enums/connection-type.enum';
import { AuditService } from '../../audit/services/audit.service';

/**
 * Error codes returned by sync-time revalidation.
 * These are stable, machine-readable codes the APP can map to user-facing
 * messages without parsing human-readable text.
 */
export const SYNC_ERROR_CODES = {
  RELATIONSHIP_REVOKED: 'RELATIONSHIP_REVOKED',
  RELATIONSHIP_EXPIRED: 'RELATIONSHIP_EXPIRED',
  PERMISSION_REVOKED: 'PERMISSION_REVOKED',
  CONSENT_WITHDRAWN: 'CONSENT_WITHDRAWN',
  SUBJECT_ACCESS_DENIED: 'SUBJECT_ACCESS_DENIED',
  REVISION_CONFLICT: 'REVISION_CONFLICT',
} as const;

export type SyncErrorCode =
  (typeof SYNC_ERROR_CODES)[keyof typeof SYNC_ERROR_CODES];

/**
 * Result of sync-time validation.
 */
export interface SyncValidationResult {
  /** Whether the requested operation is allowed at this moment. */
  allowed: boolean;
  /** Stable error code when not allowed. */
  errorCode?: SyncErrorCode;
  /** Human-readable detail (never sensitive data). */
  detail?: string;
  /** Connection revision timestamp for client cache invalidation. */
  revisionAt?: Date | null;
  /** Whether this failure should be retried (false = permanent until relationship changes). */
  retryable: boolean;
}

/**
 * ConnectionSyncValidationService — central gate for offline/sync operations.
 *
 * Backend is the source of truth. Every operation that was queued while the
 * client was offline must be re-validated against the *current* relationship,
 * permission, consent, and expiration state before being accepted.
 *
 * Usage pattern in an offline-sync endpoint:
 *   const result = await syncValidation.validateCaregiverAccess(
 *     actorUserId, patientId, requiredPermission, clientRevisionAt
 *   );
 *   if (!result.allowed) throw new SyncRejectionError(result);
 */
@Injectable()
export class ConnectionSyncValidationService {
  constructor(
    @InjectRepository(Connection)
    private readonly connectionRepo: Repository<Connection>,
    private readonly audit: AuditService,
  ) {}

  /**
   * Validate that a caregiver actor may perform an operation on a patient
   * subject right now. This is called at sync time for offline-queued ops.
   *
   * Checks:
   *   1. Connection exists and is ACTIVE (not revoked)
   *   2. Connection not expired (expires_at in future or NULL)
   *   3. Required permission present in connection.permissions
   *   4. Revision conflict if client's known revision predates a change
   *
   * Consent withdrawal is NOT checked here — consent lives in ConsentService
   * and is checked at the treatment-module level. This service handles the
   * relationship + permission layer only.
   */
  async validateCaregiverAccess({
    actorUserId,
    patientId,
    caregiverId,
    requiredPermission,
    clientRevisionAt,
  }: {
    actorUserId: string;
    patientId: string;
    caregiverId: string;
    requiredPermission?: string;
    clientRevisionAt?: Date | null;
  }): Promise<SyncValidationResult> {
    const connection = await this.connectionRepo.findOne({
      where: {
        requester_person_id: patientId,
        target_person_id: patientId,
        acceptor_account_id: actorUserId,
        acceptor_person_id: caregiverId,
        connection_type: ConnectionType.CAREGIVER,
      },
    });

    if (!connection) {
      await this.audit.log({
        entityType: 'connection',
        entityId: patientId,
        action: 'sync.access_denied',
        userId: actorUserId,
        payload: {
          reason: 'NO_RELATIONSHIP',
          patientId,
          caregiverId,
          requiredPermission,
        },
      });
      return {
        allowed: false,
        errorCode: SYNC_ERROR_CODES.SUBJECT_ACCESS_DENIED,
        detail: 'No active relationship between caregiver and patient.',
        retryable: false,
      };
    }

    // 1. Revocation check
    if (
      connection.status !== ConnectionStatus.ACTIVE ||
      connection.revoked_at
    ) {
      await this.audit.log({
        entityType: 'connection',
        entityId: connection.id,
        action: 'sync.access_denied',
        userId: actorUserId,
        payload: {
          reason: 'RELATIONSHIP_REVOKED',
          connectionId: connection.id,
          patientId,
          caregiverId,
          revoked_at: connection.revoked_at,
        },
      });
      return {
        allowed: false,
        errorCode: SYNC_ERROR_CODES.RELATIONSHIP_REVOKED,
        detail: 'The caregiver relationship has been revoked.',
        revisionAt: connection.revoked_at,
        retryable: false,
      };
    }

    // 2. Expiration check
    if (connection.expires_at && connection.expires_at <= new Date()) {
      await this.audit.log({
        entityType: 'connection',
        entityId: connection.id,
        action: 'sync.access_denied',
        userId: actorUserId,
        payload: {
          reason: 'RELATIONSHIP_EXPIRED',
          connectionId: connection.id,
          patientId,
          caregiverId,
          expires_at: connection.expires_at,
        },
      });
      return {
        allowed: false,
        errorCode: SYNC_ERROR_CODES.RELATIONSHIP_EXPIRED,
        detail: 'The caregiver relationship has expired.',
        revisionAt: connection.expires_at,
        retryable: false,
      };
    }

    // 3. Permission check
    if (requiredPermission) {
      const permissions = Array.isArray(connection.permissions)
        ? connection.permissions
        : [];
      if (!permissions.includes(requiredPermission)) {
        await this.audit.log({
          entityType: 'connection',
          entityId: connection.id,
          action: 'sync.access_denied',
          userId: actorUserId,
          payload: {
            reason: 'PERMISSION_REVOKED',
            connectionId: connection.id,
            patientId,
            caregiverId,
            requiredPermission,
            heldPermissions: permissions,
          },
        });
        return {
          allowed: false,
          errorCode: SYNC_ERROR_CODES.PERMISSION_REVOKED,
          detail: `Permission '${requiredPermission}' is not granted on this relationship.`,
          revisionAt: connection.updated_at ?? connection.created_at,
          retryable: false,
        };
      }
    }

    // 4. Revision conflict — client's known revision predates a change
    const connectionRevision = connection.updated_at ?? connection.created_at;
    if (clientRevisionAt && connectionRevision > clientRevisionAt) {
      await this.audit.log({
        entityType: 'connection',
        entityId: connection.id,
        action: 'sync.revision_conflict',
        userId: actorUserId,
        payload: {
          reason: 'REVISION_CONFLICT',
          connectionId: connection.id,
          clientRevisionAt,
          serverRevisionAt: connectionRevision,
        },
      });
      return {
        allowed: false,
        errorCode: SYNC_ERROR_CODES.REVISION_CONFLICT,
        detail:
          'The relationship has changed since your last sync. Please refresh and retry.',
        revisionAt: connectionRevision,
        retryable: true, // client should refresh relationship state then retry
      };
    }

    // All checks passed
    await this.audit.log({
      entityType: 'connection',
      entityId: connection.id,
      action: 'sync.access_allowed',
      userId: actorUserId,
      payload: {
        reason: 'OK',
        connectionId: connection.id,
        patientId,
        caregiverId,
        requiredPermission,
      },
    });

    return {
      allowed: true,
      revisionAt: connectionRevision,
      retryable: false,
    };
  }

  /**
   * Validate that a connection still exists and is active for a given
   * actor→subject pair, without requiring a specific permission.
   * Used as a fast-path check before deeper module-level authorization.
   */
  async validateRelationshipActive({
    actorUserId,
    patientId,
    caregiverId,
  }: {
    actorUserId: string;
    patientId: string;
    caregiverId: string;
  }): Promise<SyncValidationResult> {
    return this.validateCaregiverAccess({
      actorUserId,
      patientId,
      caregiverId,
    });
  }
}

/**
 * Error thrown when sync-time validation rejects an offline-queued operation.
 * Carries the structured SyncValidationResult so the HTTP layer can map it
 * to a stable error contract.
 */
export class SyncRejectionError extends Error {
  readonly errorCode: SyncErrorCode;
  readonly detail: string;
  readonly retryable: boolean;
  readonly revisionAt?: Date | null;

  constructor(result: SyncValidationResult) {
    super(result.detail ?? 'Sync operation rejected.');
    this.name = 'SyncRejectionError';
    this.errorCode = result.errorCode ?? 'SUBJECT_ACCESS_DENIED';
    this.detail = result.detail ?? 'Sync operation rejected.';
    this.retryable = result.retryable ?? false;
    this.revisionAt = result.revisionAt ?? null;
    Object.setPrototypeOf(this, SyncRejectionError.prototype);
  }
}
