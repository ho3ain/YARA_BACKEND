import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository } from 'typeorm';
import { MedicalAuditLog } from '../../../entities/audit/medical-audit-log.entity';

@Injectable()
export class AuditService {
  constructor(
    @InjectRepository(MedicalAuditLog)
    private readonly auditRepo: Repository<MedicalAuditLog>,
  ) {}

  async log(params: {
    entityType: string;
    entityId: string;
    action: string;
    userId: string;
    payload?: any;
    /** OPS-033, optional: 'allowed' | 'denied' | … (never required by old callers). */
    result?: string;
    correlationId?: string;
    ip?: string;
    organizationId?: string;
    /**
     * OPS-042, optional: an EntityManager when the audit row MUST commit in
     * the SAME transaction as the mutation it witnesses (all-or-nothing).
     * Omitted → the standalone insert behaves exactly as before.
     */
    entityManager?: EntityManager;
  }) {
    const repo: Repository<MedicalAuditLog> = params.entityManager
      ? params.entityManager.getRepository(MedicalAuditLog)
      : this.auditRepo;
    const log = repo.create({
      entity_type: params.entityType,
      entity_id: params.entityId,
      action: params.action,
      performed_by: params.userId,
      payload: params.payload,
      result: params.result ?? null,
      correlation_id: params.correlationId ?? null,
      ip: params.ip ?? null,
      organization_id: params.organizationId ?? null,
    });

    await repo.save(log);
  }
}
