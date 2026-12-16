import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  GoneException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, LessThan, Repository } from 'typeorm';
import { Patient } from '../../../entities/user-profiles/patient.entity';
import { Connection } from '../entities/connection.entity';
import { ConnectionStatus } from '../enums/connection-status.enum';
import { ConnectionRequest } from '../entities/connectionRequest.entity';
import { ConnectionRequestStatus } from '../enums/connection-request-status.enum';
import {
  ConnectionTargetType,
  ConnectionType,
  PHARMACY_CONNECTION_PERMISSIONS,
} from '../enums/connection-type.enum';
import { ConnectionAuditService } from './connectionAudit.service';
import { CareCircleLifecycleNotifier } from '../../notification/services/care-circle-lifecycle-notifier.service';
import { ConnectionCodeService } from './connectionCode.service';
import { assertConnectionPermissions } from '../connection-permissions.policy';

/**
 * Service response shape for connection request creation.
 *
 * Includes the plaintext code and qr_ref (returned ONCE at creation).
 */
export interface CreatedConnectionRequest {
  id: string;
  connection_type: ConnectionType;
  target_type: ConnectionTargetType;
  requested_permissions: string[];
  code: string; // PLAINTEXT — returned only here
  qr_ref: string; // PLAINTEXT — returned only here
  expires_at: string;
  status: ConnectionRequestStatus;
  created_at: string;
}

/**
 * Lookup result: connection request + non-sensitive requester identity.
 */
export interface LookupResult {
  connection_request: {
    id: string;
    connection_type: ConnectionType;
    target_type: ConnectionTargetType;
    requested_permissions: string[];
    expires_at: string;
    status: ConnectionRequestStatus;
  };
  requester_identity: {
    display_name: string;
    avatar_url?: string;
    account_type: 'patient' | 'caregiver' | 'doctor' | 'pharmacy';
  };
}

export interface AuthenticatedActor {
  user_id: string;
  // SUPER-ADMIN FOUNDATION: the vocabulary widened by the new real role; the
  // lookup flow itself branches on user_id/membership only, never on this
  // string, so widening the type changes no runtime behavior.
  role:
    | 'patient'
    | 'caregiver'
    | 'pharmacist'
    | 'doctor'
    | 'admin'
    | 'super_admin'
    | 'support';
}

export interface ResolvedActor {
  account_id: string;
  person_id: string;
  person_type: 'patient' | 'caregiver' | 'pharmacist' | 'doctor';
}

@Injectable()
export class ConnectionRequestService {
  private readonly logger = new Logger(ConnectionRequestService.name);
  private readonly TTL_MINUTES: number;
  private readonly MAX_ACTIVE_REQUESTS_PER_USER = 5;

  constructor(
    @InjectRepository(ConnectionRequest)
    private readonly requestRepo: Repository<ConnectionRequest>,
    private readonly dataSource: DataSource,
    private readonly codeService: ConnectionCodeService,
    private readonly auditService: ConnectionAuditService,
    private readonly notifier: CareCircleLifecycleNotifier,
    configService: ConfigService,
  ) {
    this.TTL_MINUTES = Number(
      configService.get<string>('CONNECTION_CODE_TTL_MINUTES') ?? '10',
    );
  }

  /**
   * Create a new ConnectionRequest.
   *
   * - Generates a 6-digit code and an opaque QR ref
   * - Hashes both for storage
   * - Returns the plaintext values ONCE (caller must display them immediately)
   */
  async create(
    actor: ResolvedActor,
    connectionType: ConnectionType,
    targetType: ConnectionTargetType,
    requestedPermissions: string[],
    durationDays?: number | null,
  ): Promise<CreatedConnectionRequest> {
    assertConnectionPermissions(connectionType, requestedPermissions);

    // Pro tier rule for Caregivers: Free tier can have at most 1 active caregiver connection
    if (connectionType === ConnectionType.CAREGIVER) {
      const activeCaregiversCount = await this.dataSource
        .getRepository(Connection)
        .count({
          where: {
            requester_person_id: actor.person_id,
            connection_type: ConnectionType.CAREGIVER,
            status: ConnectionStatus.ACTIVE,
          },
        });

      if (activeCaregiversCount >= 1) {
        const isPro = await this.checkProEntitlement(actor.account_id);
        if (!isPro) {
          throw new ForbiddenException({
            message:
              'برای افزودن بیش از یک همراه درمان، نیاز به ارتقا به اشتراک پرو دارید.',
            error_code: 'PRO_SUBSCRIPTION_REQUIRED',
          });
        }
      }
    }

    // 1. Auto-cleanup: Lazily expire all pending requests whose TTL has passed
    await this.requestRepo.update(
      {
        requester_account_id: actor.account_id,
        status: ConnectionRequestStatus.PENDING,
        expires_at: LessThan(new Date()),
      },
      { status: ConnectionRequestStatus.EXPIRED },
    );

    // 2. Enforce active pending requests pool without hard blocking
    const activePending = await this.requestRepo.find({
      where: {
        requester_account_id: actor.account_id,
        status: ConnectionRequestStatus.PENDING,
      },
      order: { created_at: 'ASC' },
    });

    if (activePending.length >= this.MAX_ACTIVE_REQUESTS_PER_USER) {
      // Roll over the oldest pending requests so the user is never blocked
      const excessCount = activePending.length - this.MAX_ACTIVE_REQUESTS_PER_USER + 1;
      const toExpire = activePending.slice(0, excessCount);
      for (const req of toExpire) {
        await this.requestRepo.update(
          { id: req.id },
          { status: ConnectionRequestStatus.EXPIRED },
        );
      }
    }

    // 3. Generate plaintext values
    const code = this.codeService.generateCode();
    const qrRef = this.codeService.generateQrRef();
    const codeHash = this.codeService.hash(code);
    const qrRefHash = this.codeService.hash(qrRef);
    const expiresAt = new Date(Date.now() + this.TTL_MINUTES * 60_000);

    // 4. Save (code_hash + qr_ref_hash only)
    const request = this.requestRepo.create({
      requester_account_id: actor.account_id,
      requester_person_id: actor.person_id,
      connection_type: connectionType,
      target_type: targetType,
      requested_permissions: requestedPermissions,
      relationship_duration_days: durationDays ?? null,
      code_hash: codeHash,
      qr_ref_hash: qrRefHash,
      expires_at: expiresAt,
      consumed_at: null,
      status: ConnectionRequestStatus.PENDING,
    });
    const saved = await this.requestRepo.save(request);

    // 5. Audit
    await this.auditService.record(
      'CONNECTION_REQUEST_CREATED',
      actor.account_id,
      {
        connectionRequestId: saved.id,
        metadata: {
          connection_type: connectionType,
          target_type: targetType,
          permissions_count: requestedPermissions.length,
          expires_at: expiresAt.toISOString(),
        },
      },
    );

    return {
      id: saved.id,
      connection_type: connectionType,
      target_type: targetType,
      requested_permissions: requestedPermissions,
      code,
      qr_ref: qrRef,
      expires_at: expiresAt.toISOString(),
      status: ConnectionRequestStatus.PENDING,
      created_at: saved.created_at.toISOString(),
    };
  }

  /**
   * Look up a ConnectionRequest by code or qr_ref.
   *
   * Returns non-sensitive requester identity.
   * Throws:
   *   - 404 NOT_FOUND if not found
   *   - 410 GONE if expired or consumed
   *   - 403 FORBIDDEN if self-lookup
   *   - 400 BAD_REQUEST if neither code nor qr_ref provided
   */
  async lookup(
    actor: AuthenticatedActor,
    code?: string,
    qrRef?: string,
  ): Promise<LookupResult> {
    if (!code && !qrRef) {
      throw new BadRequestException('Either code or qr_ref must be provided');
    }

    // Find by hash
    const hash = code
      ? this.codeService.hash(code)
      : this.codeService.hash(qrRef!);

    const whereCondition = code ? { code_hash: hash } : { qr_ref_hash: hash };

    const request = await this.requestRepo.findOne({
      where: whereCondition,
    });

    if (!request) {
      await this.auditService.record(
        'CONNECTION_LOOKUP_FAILED',
        actor.user_id,
        {
          metadata: { lookup_type: code ? 'code' : 'qr_ref' },
        },
      );
      throw new NotFoundException('Connection request not found');
    }

    // Self-connection check
    if (request.requester_account_id === actor.user_id) {
      throw new ForbiddenException({
        message: 'You cannot connect to your own account',
        error_code: 'CANNOT_CONNECT_TO_SELF',
      });
    }

    // Status checks
    if (
      request.status === ConnectionRequestStatus.EXPIRED ||
      request.expires_at.getTime() < Date.now()
    ) {
      // Mark as expired (lazy)
      await this.requestRepo.update(
        { id: request.id },
        { status: ConnectionRequestStatus.EXPIRED },
      );
      await this.auditService.record('CONNECTION_EXPIRED', actor.user_id, {
        connectionRequestId: request.id,
      });
      throw new GoneException({
        message: 'This connection request has expired',
        error_code: 'CONNECTION_REQUEST_EXPIRED',
      });
    }

    if (request.status === ConnectionRequestStatus.ACCEPTED) {
      const existingConn = await this.dataSource
        .getRepository(Connection)
        .findOne({
          where: {
            requester_person_id: request.requester_person_id,
            acceptor_account_id: actor.user_id,
            status: ConnectionStatus.ACTIVE,
          },
        });
      if (!existingConn) {
        throw new GoneException({
          message: 'This connection request has already been accepted',
          error_code: 'CONNECTION_REQUEST_ALREADY_ACCEPTED',
        });
      }
    }

    if (request.status === ConnectionRequestStatus.REJECTED) {
      throw new GoneException({
        message: 'This connection request was rejected',
        error_code: 'CONNECTION_REQUEST_ALREADY_REJECTED',
      });
    }

    if (request.status === ConnectionRequestStatus.REVOKED) {
      throw new GoneException({
        message: 'This connection request was revoked by creator',
        error_code: 'CONNECTION_REQUEST_REVOKED',
      });
    }

    if (
      request.status !== ConnectionRequestStatus.PENDING &&
      request.status !== ConnectionRequestStatus.ACCEPTED
    ) {
      throw new GoneException({
        message: `This connection request is ${request.status} and cannot be used`,
        error_code: 'CONNECTION_REQUEST_NOT_PENDING',
      });
    }

    // Audit
    await this.auditService.record(
      code ? 'CONNECTION_CODE_USED' : 'CONNECTION_QR_SCANNED',
      actor.user_id,
      { connectionRequestId: request.id },
    );

    // Return non-sensitive identity. Enrich from Patient profile if available.
    let displayName = 'کاربر یارا';
    let avatarUrl: string | undefined = undefined;

    try {
      const patient = await this.dataSource.getRepository(Patient).findOne({
        where: { user_id: request.requester_account_id },
      });
      if (patient) {
        if (patient.nickname) {
          displayName = patient.nickname;
        } else if (patient.first_name || patient.last_name) {
          displayName = [patient.first_name, patient.last_name]
            .filter(Boolean)
            .join(' ');
        }
        avatarUrl = patient.profile_picture_url ?? undefined;
      }
    } catch {
      displayName = 'کاربر یارا';
    }

    return {
      connection_request: {
        id: request.id,
        connection_type: request.connection_type,
        target_type: request.target_type,
        requested_permissions: request.requested_permissions,
        expires_at: request.expires_at.toISOString(),
        status: request.status,
      },
      requester_identity: {
        display_name: displayName,
        avatar_url: avatarUrl,
        account_type: 'patient',
      },
    };
  }

  async getById(id: string): Promise<ConnectionRequest> {
    const request = await this.requestRepo.findOne({ where: { id } });
    if (!request) {
      throw new NotFoundException('Connection request not found');
    }
    return request;
  }

  /**
   * Accept a ConnectionRequest.
   *
   * Uses a transaction to atomically:
   *   1. Lock the request row
   *   2. Validate (status pending, not expired, not self)
   *   3. Mark as accepted (consumed)
   *   4. Caller will then create Connection in same transaction
   */
  async acceptInTransaction(
    requestId: string,
    acceptorAccountId: string,
    manager: EntityManager,
  ): Promise<ConnectionRequest> {
    const request = await manager
      .createQueryBuilder(ConnectionRequest, 'cr')
      .setLock('pessimistic_write')
      .where('cr.id = :id', { id: requestId })
      .getOne();

    if (!request) {
      throw new NotFoundException('Connection request not found');
    }
    if (request.requester_account_id === acceptorAccountId) {
      throw new ForbiddenException({
        message: 'You cannot accept your own connection request',
        error_code: 'CANNOT_CONNECT_TO_SELF',
      });
    }
    if (
      request.status === ConnectionRequestStatus.EXPIRED ||
      request.expires_at.getTime() < Date.now()
    ) {
      await manager.update(
        ConnectionRequest,
        { id: request.id },
        { status: ConnectionRequestStatus.EXPIRED },
      );
      throw new GoneException({
        message: 'This connection request has expired',
        error_code: 'CONNECTION_REQUEST_EXPIRED',
      });
    }
    if (request.status === ConnectionRequestStatus.ACCEPTED) {
      const existingConn = await manager.findOne(Connection, {
        where: {
          requester_person_id: request.requester_person_id,
          acceptor_account_id: acceptorAccountId,
          status: ConnectionStatus.ACTIVE,
        },
      });
      if (existingConn) {
        return request;
      }
      throw new GoneException({
        message: 'This connection request has already been accepted',
        error_code: 'CONNECTION_REQUEST_ALREADY_ACCEPTED',
      });
    }
    if (request.status === ConnectionRequestStatus.REJECTED) {
      throw new GoneException({
        message: 'This connection request was rejected',
        error_code: 'CONNECTION_REQUEST_ALREADY_REJECTED',
      });
    }
    if (request.status === ConnectionRequestStatus.REVOKED) {
      throw new GoneException({
        message: 'This connection request was revoked by creator',
        error_code: 'CONNECTION_REQUEST_REVOKED',
      });
    }
    if (
      request.status !== ConnectionRequestStatus.PENDING &&
      request.status !== ConnectionRequestStatus.ACCEPTED
    ) {
      throw new GoneException({
        message: `This connection request is ${request.status} and cannot be accepted`,
        error_code: 'CONNECTION_REQUEST_NOT_PENDING',
      });
    }

    await manager.update(
      ConnectionRequest,
      { id: request.id },
      {
        status: ConnectionRequestStatus.ACCEPTED,
        consumed_at: new Date(),
      },
    );
    return {
      ...request,
      status: ConnectionRequestStatus.ACCEPTED,
      consumed_at: new Date(),
    };
  }

  async reject(requestId: string, actorAccountId: string): Promise<void> {
    const request = await this.getById(requestId);
    if (request.requester_account_id === actorAccountId) {
      throw new ForbiddenException({
        message: 'You cannot reject your own connection request',
        error_code: 'CANNOT_CONNECT_TO_SELF',
      });
    }
    if (
      request.status === ConnectionRequestStatus.EXPIRED ||
      request.expires_at.getTime() < Date.now()
    ) {
      await this.requestRepo.update(
        { id: requestId },
        { status: ConnectionRequestStatus.EXPIRED },
      );
      throw new GoneException({
        message: 'This connection request has expired',
        error_code: 'CONNECTION_REQUEST_EXPIRED',
      });
    }
    if (request.status === ConnectionRequestStatus.ACCEPTED) {
      throw new GoneException({
        message: 'This connection request is already accepted',
        error_code: 'CONNECTION_REQUEST_ALREADY_ACCEPTED',
      });
    }
    if (request.status === ConnectionRequestStatus.REJECTED) {
      throw new GoneException({
        message: 'This connection request is already rejected',
        error_code: 'CONNECTION_REQUEST_ALREADY_REJECTED',
      });
    }
    if (request.status !== ConnectionRequestStatus.PENDING) {
      throw new GoneException({
        message: `This connection request is already ${request.status}`,
        error_code: 'CONNECTION_REQUEST_NOT_PENDING',
      });
    }
    await this.requestRepo.update(
      { id: requestId },
      { status: ConnectionRequestStatus.REJECTED },
    );
    await this.auditService.record('CONNECTION_REJECTED', actorAccountId, {
      connectionRequestId: requestId,
    });
    // Spec §10.2: tell the requester the invitation was declined (no PHI).
    if (request.requester_account_id !== actorAccountId) {
      await this.notifier.notify({
        userId: request.requester_account_id,
        event: 'connection.rejected',
        subject: 'دعوت همراهی رد شد',
        body: 'دعوت همراهی شما توسط گیرنده رد شد.',
        entityId: requestId,
      });
    }
  }

  async revoke(requestId: string, actorAccountId: string): Promise<void> {
    const request = await this.getById(requestId);
    if (request.requester_account_id !== actorAccountId) {
      throw new ForbiddenException(
        'Only the requester can revoke a connection request',
      );
    }
    if (request.status !== ConnectionRequestStatus.PENDING) {
      throw new GoneException(
        `This connection request is already ${request.status}`,
      );
    }
    await this.requestRepo.update(
      { id: requestId },
      { status: ConnectionRequestStatus.REVOKED },
    );
    await this.auditService.record('CONNECTION_REVOKED', actorAccountId, {
      connectionRequestId: requestId,
    });
  }

  /**
   * List all ConnectionRequests created by the user.
   */
  async listForUser(
    userId: string,
    status?: string,
  ): Promise<ConnectionRequest[]> {
    // 1. Lazy expire any outdated pending requests
    await this.requestRepo
      .createQueryBuilder()
      .update(ConnectionRequest)
      .set({ status: ConnectionRequestStatus.EXPIRED })
      .where('requester_account_id = :userId', { userId })
      .andWhere('status = :pending', { pending: ConnectionRequestStatus.PENDING })
      .andWhere('expires_at < :now', { now: new Date() })
      .execute();

    // 2. Fetch requests
    const qb = this.requestRepo
      .createQueryBuilder('cr')
      .where('cr.requester_account_id = :userId', { userId })
      .orderBy('cr.created_at', 'DESC');

    if (status) {
      qb.andWhere('cr.status = :status', { status });
    }

    return qb.getMany();
  }

  /**
   * Update permissions on a pending ConnectionRequest.
   */
  async updatePendingPermissions(
    requestId: string,
    actorAccountId: string,
    requestedPermissions: string[],
  ): Promise<ConnectionRequest> {
    const request = await this.getById(requestId);
    if (request.requester_account_id !== actorAccountId) {
      throw new ForbiddenException(
        'Only the requester can update connection request permissions',
      );
    }
    if (request.status !== ConnectionRequestStatus.PENDING) {
      throw new GoneException(
        `Cannot update permissions for a request with status ${request.status}`,
      );
    }
    if (request.expires_at.getTime() < Date.now()) {
      await this.requestRepo.update(
        { id: requestId },
        { status: ConnectionRequestStatus.EXPIRED },
      );
      throw new GoneException({
        message: 'This connection request has expired',
        error_code: 'CONNECTION_REQUEST_EXPIRED',
      });
    }

    request.requested_permissions = requestedPermissions;
    const updated = await this.requestRepo.save(request);

    await this.auditService.record(
      'CONNECTION_PERMISSIONS_UPDATED',
      actorAccountId,
      {
        connectionRequestId: requestId,
        metadata: { requested_permissions: requestedPermissions },
      },
    );

    return updated;
  }

  /**
   * Regenerate: revoke current, create new.
   * Returns the new request (with new code + qr_ref).
   */
  async regenerate(
    requestId: string,
    actor: ResolvedActor,
  ): Promise<CreatedConnectionRequest> {
    const old = await this.getById(requestId);
    if (old.requester_account_id !== actor.account_id) {
      throw new ForbiddenException(
        'Only the requester can regenerate a connection request',
      );
    }
    if (
      old.status !== ConnectionRequestStatus.PENDING &&
      old.status !== ConnectionRequestStatus.EXPIRED
    ) {
      throw new GoneException(
        `This connection request is ${old.status} and cannot be regenerated`,
      );
    }
    // Revoke old if it was pending
    if (old.status === ConnectionRequestStatus.PENDING) {
      await this.requestRepo.update(
        { id: requestId },
        { status: ConnectionRequestStatus.REVOKED },
      );
      await this.auditService.record('CONNECTION_REVOKED', actor.account_id, {
        connectionRequestId: requestId,
        metadata: { reason: 'regenerated' },
      });
    }
    // Create new (audit "regenerated" as well)
    const created = await this.create(
      actor,
      old.connection_type,
      old.target_type,
      old.requested_permissions,
      old.relationship_duration_days ?? undefined,
    );
    await this.auditService.record('CONNECTION_REGENERATED', actor.account_id, {
      connectionRequestId: created.id,
      metadata: { previous_request_id: requestId },
    });
    return created;
  }

  /**
   * Helper: Check if account has an active Pro subscription entitlement
   */
  private async checkProEntitlement(userId: string): Promise<boolean> {
    try {
      const activeSub = await this.dataSource.query(
        `SELECT subscription_id, status, ends_at FROM "consultation_commerce"."user_subscriptions"
         WHERE "user_id" = $1 AND "status" = 'active' AND ("ends_at" IS NULL OR "ends_at" > NOW())
         LIMIT 1`,
        [userId],
      );
      return Array.isArray(activeSub) && activeSub.length > 0;
    } catch {
      return false;
    }
  }

  /**
   * Cleanup: mark expired requests as EXPIRED.
   * Should be called periodically (cron).
   */
  async cleanupExpired(): Promise<number> {
    const result = await this.requestRepo
      .createQueryBuilder()
      .update(ConnectionRequest)
      .set({ status: ConnectionRequestStatus.EXPIRED })
      .where('status = :pending', {
        pending: ConnectionRequestStatus.PENDING,
      })
      .andWhere('expires_at < :now', { now: new Date() })
      .execute();
    return result.affected || 0;
  }
}
import { renderMessage } from 'src/common/i18n/message-catalog';
