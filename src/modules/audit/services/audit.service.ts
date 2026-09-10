import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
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
  }) {
    const log = this.auditRepo.create({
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

    await this.auditRepo.save(log);
  }
}
