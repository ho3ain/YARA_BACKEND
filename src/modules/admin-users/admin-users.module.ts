import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { User } from '../../entities/auth/user.entity';
import { UserSession } from '../../entities/auth/user-session.entity';
import { UserVerificationToken } from '../../entities/auth/user-verification-token.entity';
import { UserSecuritySettings } from '../../entities/auth/user-security-settings.entity';
import { Organization } from '../../entities/organization/organization.entity';
import { OrganizationMember } from '../../entities/organization/organization-member.entity';
import { Patient } from '../../entities/user-profiles/patient.entity';
import { Pharmacist } from '../../entities/user-profiles/pharmacist.entity';
import { Doctor } from '../../entities/user-profiles/doctor.entity';
import { Caregiver } from '../../entities/user-profiles/caregiver.entity';
import { PatientMedication } from '../../entities/medication/patient-medication.entity';
import { Prescription } from '../../entities/prescription/prescription.entity';
import { MeasurementRecord } from '../../entities/measurement/measurement-record.entity';
import { MedicalAuditLog } from '../../entities/audit/medical-audit-log.entity';
import { AuditModule } from '../audit/audit.module';
import { SecurityModule } from '../security/security.module';
import { AuthModule } from '../auth/auth.module';
import { AuthorizationModule } from '../authorization/authorization.module';
import { NotificationModule } from '../notification/notification.module';
import { AdminUsersController } from './controllers/admin-users.controller';
import { AdminUserDetailController } from './controllers/admin-user-detail.controller';
import { AccountPasswordController } from './controllers/account-password.controller';
import { AdminUsersService } from './services/admin-users.service';
import { AdminUserDetailService } from './services/admin-user-detail.service';
import { AccountPasswordService } from './services/account-password.service';

/**
 * OPS-010 — staff account provisioning (`admin/users`).
 * OPS-032 — Admin User 360 detail/health surfaces (same admin-users domain).
 *
 * Depends on the audit module (every mutation and PII reveal is audited), the
 * auth module (live permission resolution) and the authorization module (the
 * locked health access policy decides every clinical view).
 */
@Module({
  imports: [
    SecurityModule,
    TypeOrmModule.forFeature([
      User,
      UserSession,
      UserVerificationToken,
      UserSecuritySettings,
      Organization,
      OrganizationMember,
      Patient,
      Pharmacist,
      Doctor,
      Caregiver,
      PatientMedication,
      Prescription,
      MeasurementRecord,
      MedicalAuditLog,
    ]),
    AuditModule,
    AuthModule,
    AuthorizationModule,
    NotificationModule,
  ],
  controllers: [
    AdminUsersController,
    AdminUserDetailController,
    AccountPasswordController,
  ],
  providers: [
    AdminUsersService,
    AdminUserDetailService,
    AccountPasswordService,
  ],
  exports: [AdminUsersService],
})
export class AdminUsersModule {}
