import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Brackets, DataSource, Repository } from 'typeorm';
import { Connection } from '../entities/connection.entity';
import { ConnectionStatus } from '../enums/connection-status.enum';
import { ConnectionType } from '../enums/connection-type.enum';
import { ConnectionRequestService } from './connectionRequest.service';
import { ConnectionAuditService } from './connectionAudit.service';
import { PharmacyConnectionQueryService } from './pharmacyConnectionQuery.service';
import { derivePatientRef } from '../utils/patient-ref.util';

export interface CreateConnectionInput {
  requestId: string;
  acceptorAccountId: string;
  acceptorPersonId: string;
  acceptorPersonType: 'patient' | 'caregiver' | 'pharmacist' | 'doctor';
  permissions: string[];
  /**
   * PHARMACY-type connections only: the accepting pharmacist's membership
   * pharmacy id (resolved server-side, fail closed). Persisted on the
   * Connection row as the tenant-isolation anchor for pharmacy-scoped reads.
   */
  pharmacyId?: string | null;
}

@Injectable()
export class ConnectionService {
  constructor(
    @InjectRepository(Connection)
    private readonly connectionRepo: Repository<Connection>,
    private readonly requestService: ConnectionRequestService,
    private readonly auditService: ConnectionAuditService,
    private readonly dataSource: DataSource,
    private readonly connectionQuery: PharmacyConnectionQueryService,
  ) {}

  /**
   * Accept a connection request and create the Connection.
   * Atomic operation: validates request, marks consumed, creates connection.
   */
  async acceptRequest(input: CreateConnectionInput): Promise<Connection> {
    return this.dataSource.transaction(async (manager) => {
      // 1. Mark the request as accepted (locks row)
      const accepted =
        await this.requestService.acceptInTransaction(
          input.requestId,
          input.acceptorAccountId,
        );

      // 2. Duplicate connection check
      const existing = await manager.findOne(Connection, {
        where: {
          requester_person_id: accepted.requester_person_id,
          acceptor_account_id: input.acceptorAccountId,
          connection_type: accepted.connection_type,
          status: ConnectionStatus.ACTIVE,
        },
      });
      if (existing) {
        throw new ForbiddenException(
          'A connection of this type already exists between these accounts',
        );
      }

      // 3. Create the Connection
      const connection = manager.create(Connection, {
        requester_person_id: accepted.requester_person_id,
        acceptor_account_id: input.acceptorAccountId,
        acceptor_person_id: input.acceptorPersonId,
        target_person_id: accepted.requester_person_id,
        connection_type: accepted.connection_type,
        // PHARMACY connections are pinned to the acceptor's membership
        // pharmacy (tenant isolation); all other types keep NULL.
        pharmacy_id:
          accepted.connection_type === ConnectionType.PHARMACY
            ? (input.pharmacyId ?? null)
            : null,
        permissions: input.permissions,
        status: ConnectionStatus.ACTIVE,
        revoked_at: null,
      });
      const saved = await manager.save(connection);

      // 4. Audit
      await this.auditService.record(
        'CONNECTION_ACCEPTED',
        input.acceptorAccountId,
        {
          connectionRequestId: accepted.id,
          connectionId: saved.id,
          metadata: {
            connection_type: saved.connection_type,
            permissions_count: saved.permissions.length,
          },
        },
      );

      return saved;
    });
  }

  /**
   * List connections visible to the actor.
   *   - As requester (Patient): connections where their person is the target
   *   - As acceptor (Caregiver): connections where they accepted
   * Filters: type, status, pagination.
   */
  async list(
    actor: { accountId: string; personId: string },
    options: {
      type?: ConnectionType;
      status?: ConnectionStatus;
      page?: number;
      limit?: number;
    } = {},
  ): Promise<{ items: Connection[]; total: number; page: number; limit: number }> {
    const page = options.page ?? 1;
    const limit = options.limit ?? 20;
    const where = this.dataSource
      .getRepository(Connection)
      .createQueryBuilder('c')
      .where(
        new Brackets((qb) => {
          qb.where('c.target_person_id = :pid', { pid: actor.personId })
            .orWhere('c.acceptor_account_id = :aid', { aid: actor.accountId });
        }),
      );

    if (options.type) {
      where.andWhere('c.connection_type = :type', { type: options.type });
    }
    if (options.status) {
      where.andWhere('c.status = :status', { status: options.status });
    } else {
      where.andWhere('c.status = :status', {
        status: ConnectionStatus.ACTIVE,
      });
    }

    const [items, total] = await where
      .orderBy('c.created_at', 'DESC')
      .skip((page - 1) * limit)
      .take(limit)
      .getManyAndCount();

    return { items, total, page, limit };
  }

  async getById(id: string, actor: { accountId: string; personId: string }): Promise<Connection> {
    const connection = await this.connectionRepo.findOne({ where: { id } });
    if (!connection) {
      throw new NotFoundException('Connection not found');
    }
    if (
      connection.target_person_id !== actor.personId &&
      connection.acceptor_account_id !== actor.accountId
    ) {
      throw new ForbiddenException('You do not have access to this connection');
    }
    return connection;
  }

  async updatePermissions(
    id: string,
    actorAccountId: string,
    actorPersonId: string,
    permissions: string[],
  ): Promise<Connection> {
    const connection = await this.getById(id, {
      accountId: actorAccountId,
      personId: actorPersonId,
    });
    // Only the target (e.g. Patient) can update permissions
    if (connection.target_person_id !== actorPersonId) {
      throw new ForbiddenException(
        'Only the data owner can update connection permissions',
      );
    }
    if (connection.status !== ConnectionStatus.ACTIVE) {
      throw new ForbiddenException('Cannot update a revoked connection');
    }
    await this.connectionRepo.update({ id }, { permissions });
    await this.auditService.record(
      'CONNECTION_PERMISSIONS_UPDATED',
      actorAccountId,
      {
        connectionId: id,
        metadata: { permissions_count: permissions.length },
      },
    );
    return { ...connection, permissions };
  }

  async revoke(
    id: string,
    actorAccountId: string,
    actorPersonId: string,
  ): Promise<void> {
    const connection = await this.getById(id, {
      accountId: actorAccountId,
      personId: actorPersonId,
    });
    // Only the target (e.g. Patient) can revoke
    if (connection.target_person_id !== actorPersonId) {
      throw new ForbiddenException(
        'Only the data owner can revoke the connection',
      );
    }
    if (connection.status !== ConnectionStatus.ACTIVE) {
      throw new ForbiddenException('Connection is already revoked');
    }
    await this.connectionRepo.update(
      { id },
      { status: ConnectionStatus.REVOKED, revoked_at: new Date() },
    );
    await this.auditService.record(
      'CONNECTION_REVOKED',
      actorAccountId,
      {
        connectionId: id,
        metadata: { reason: 'owner_revoked' },
      },
    );
  }

  /**
   * Pharmacy-scoped connection list (Pharmacy Phase-1).
   *
   * Tenant isolation: ONLY rows whose `pharmacy_id` equals the caller's
   * membership-resolved pharmacy are returned — a pharmacy can never see
   * another pharmacy's (or another org's) connections, and the caller's
   * pharmacyId is resolved server-side (never taken from the request).
   *
   * PII: the returned projection is connection metadata only — an opaque
   * short patient reference (derived from the patient's UUID, not identity
   * data), the canonical patient subject id (`patient_id`, the id space
   * prescriptions/refills use — Phase-2, so the Create Prescription form can
   * select a CONNECTED patient without any PII search), status, type,
   * permission COUNT and timestamps. No name, phone, email, national id or
   * address is ever selected.
   */
  async listByPharmacy(
    pharmacyId: string,
    options: {
      status?: ConnectionStatus;
      page?: number;
      limit?: number;
    } = {},
  ): Promise<{
    items: Array<{
      id: string;
      patient_ref: string;
      patient_id: string | null;
      connection_type: string;
      status: string;
      permissions_count: number;
      created_at: string;
      revoked_at: string | null;
    }>;
    total: number;
    page: number;
    limit: number;
  }> {
    // PHR Phase-4: REAL server-side pagination (was a silent 50-row window
    // with a 100 cap and no total — the panel could never tell whether it
    // saw everything). Limit stays hard-capped at 100.
    const limit = Math.min(Math.max(options.limit ?? 50, 1), 100);
    const page = Math.max(options.page ?? 1, 1);

    const qb = this.connectionRepo
      .createQueryBuilder('c')
      .where('c.pharmacy_id = :pharmacyId', { pharmacyId })
      .andWhere('c.connection_type = :type', { type: ConnectionType.PHARMACY })
      .orderBy('c.created_at', 'DESC')
      .take(limit)
      .skip((page - 1) * limit);

    if (options.status) {
      qb.andWhere('c.status = :status', { status: options.status });
    }

    const [rows, total] = await qb.getManyAndCount();

    // Phase-2: bridge connection targets (patients.user_id space) to the
    // canonical patient subject id (patients.patient_id space) in ONE batch
    // query — prescriptions/refills key on patient_id, and the panel's
    // Create Prescription form selects patients from this projection.
    const patientIdsByUser =
      await this.connectionQuery.getPatientIdsByUserIds(
        rows.map((c) => c.target_person_id),
      );

    return {
      items: rows.map((c) => ({
        id: c.id,
        // Safe, opaque, deterministic patient reference — the shared Phase-1
        // derivation (last 8 hex chars of the patient's person UUID),
        // identical on every pharmacy surface (connections list, dashboard,
        // prescription list, refill queue). No identity data is exposed or
        // even carried.
        patient_ref: derivePatientRef(c.target_person_id),
        patient_id: patientIdsByUser.get(c.target_person_id) ?? null,
        connection_type: c.connection_type,
        status: c.status,
        permissions_count: Array.isArray(c.permissions)
          ? c.permissions.length
          : 0,
        created_at: c.created_at.toISOString(),
        revoked_at: c.revoked_at ? c.revoked_at.toISOString() : null,
      })),
      total,
      page,
      limit,
    };
  }
}
