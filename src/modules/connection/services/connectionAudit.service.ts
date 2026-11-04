import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository } from 'typeorm';
import { ConnectionAudit } from '../entities/connectionAudit.entity';

/**
 * ConnectionAuditService — Lifecycle event logging.
 *
 * Records all important Connection lifecycle events for security audit.
 * NEVER stores tokens, codes (plaintext or hashed), or health data.
 */
@Injectable()
export class ConnectionAuditService {
  constructor(
    @InjectRepository(ConnectionAudit)
    private readonly repo: Repository<ConnectionAudit>,
  ) {}

  async record(
    event: string,
    actorAccountId: string,
    options: {
      connectionRequestId?: string;
      connectionId?: string;
      metadata?: Record<string, unknown>;
    } = {},
    manager?: EntityManager,
  ): Promise<void> {
    const repo = manager ? manager.getRepository(ConnectionAudit) : this.repo;
    const entry = repo.create({
      event,
      actor_account_id: actorAccountId,
      connection_request_id: options.connectionRequestId ?? null,
      connection_id: options.connectionId ?? null,
      metadata: options.metadata ?? null,
    });
    await repo.save(entry);
  }
}
