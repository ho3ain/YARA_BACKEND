import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { MedicalAuditLog } from '../../entities/audit/medical-audit-log.entity';
import { AuthModule } from '../auth/auth.module';
import { AuditService } from './services/audit.service';
import { AdminAuditService } from './services/admin-audit.service';
import { AdminAuditController } from './controllers/admin-audit.controller';

/**
 * OPS-033 — the audit module now also hosts the Admin Audit Center (the
 * center reads the SAME real audit rows through the SAME repository — no
 * parallel audit table exists or is needed).
 */
@Module({
  imports: [TypeOrmModule.forFeature([MedicalAuditLog]), AuthModule],
  controllers: [AdminAuditController],
  providers: [AuditService, AdminAuditService],
  exports: [AuditService],
})
export class AuditModule {}
