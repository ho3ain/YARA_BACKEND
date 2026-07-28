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
  }) {
    const log = this.auditRepo.create({
      entity_type: params.entityType,
      entity_id: params.entityId,
      action: params.action,
      performed_by: params.userId,
      payload: params.payload,
    });

    await this.auditRepo.save(log);
  }
}
