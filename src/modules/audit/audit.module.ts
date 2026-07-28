import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { MedicalAuditLog } from '../../entities/audit/medical-audit-log.entity';
import { AuditService } from './services/audit.service';

@Module({
  imports: [TypeOrmModule.forFeature([MedicalAuditLog])],
  providers: [AuditService],
  exports: [AuditService],
})
export class AuditModule {}
