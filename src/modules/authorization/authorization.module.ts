import { SecurityModule } from '../security/security.module';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { Connection } from '../connection/entities/connection.entity';
import { Doctor } from '../../entities/user-profiles/doctor.entity';
import { User } from '../../entities/auth/user.entity';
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
  imports: [
    SecurityModule,
    TypeOrmModule.forFeature([Connection, Doctor, User]),
    AuditModule,
  ],
  providers: [AuthorizationPolicyService],
  exports: [AuthorizationPolicyService],
})
export class AuthorizationModule {}
