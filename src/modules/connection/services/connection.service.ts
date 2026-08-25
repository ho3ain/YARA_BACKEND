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

export interface CreateConnectionInput {
  requestId: string;
  acceptorAccountId: string;
  acceptorPersonId: string;
  acceptorPersonType: 'patient' | 'caregiver' | 'pharmacist' | 'doctor';
  permissions: string[];
}

@Injectable()
export class ConnectionService {
  constructor(
    @InjectRepository(Connection)
    private readonly connectionRepo: Repository<Connection>,
    private readonly requestService: ConnectionRequestService,
    private readonly auditService: ConnectionAuditService,
    private readonly dataSource: DataSource,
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
}
