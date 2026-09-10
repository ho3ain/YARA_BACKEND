import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { Connection } from '../connection/entities/connection.entity';
import { AuditModule } from '../audit/audit.module';
import { AuthorizationPolicyService } from './services/authorization-policy.service';

/**
 * OPS-015 — the single place clinical (patient-data) access is decided.
 *
 * Consumed by PatientAccessService (the doctor branch) today, and by the
 * support-context / doctor-detail surfaces in their own roadmap steps. The
 * decision contract is `{ allowed, reason }` with stable machine codes.
 */
@Module({
  imports: [TypeOrmModule.forFeature([Connection]), AuditModule],
  providers: [AuthorizationPolicyService],
  exports: [AuthorizationPolicyService],
})
export class AuthorizationModule {}
