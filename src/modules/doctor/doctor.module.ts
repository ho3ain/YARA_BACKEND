import { Module } from '@nestjs/common';
import { SecurityModule } from '../security/security.module';
import { TypeOrmModule } from '@nestjs/typeorm';

import { Patient } from '../../entities/user-profiles/patient.entity';
import { MedicationPlan } from '../../entities/medication/medication-plan.entity';
import { AuthModule } from '../auth/auth.module';
import { AuthorizationModule } from '../authorization/authorization.module';
import { AuditModule } from '../audit/audit.module';

import { DoctorPatientsController } from './controllers/doctorPatients.controller';
import { DoctorPatientsService } from './services/doctorPatients.service';

/**
 * OPS-080/081/082 — the doctor workspace module.
 *
 * The workspace ADDS doctor-scoped surfaces; it creates NO parallel
 * platform: authorization flows through the ONE AuthorizationPolicyService
 * (OPS-015), audit through the ONE AuditService, and (OPS-082) messaging
 * through the ONE conversation/message model. New workspace = new domain
 * module, never a new platform (locked Phase-0.5 architecture rule).
 */
@Module({
  imports: [
    SecurityModule,
    TypeOrmModule.forFeature([Patient, MedicationPlan]),
    AuthModule, // exports PermissionsService (the shared PermissionGuard)
    AuthorizationModule,
    AuditModule,
  ],
  controllers: [DoctorPatientsController],
  providers: [DoctorPatientsService],
  exports: [DoctorPatientsService],
})
export class DoctorModule {}
