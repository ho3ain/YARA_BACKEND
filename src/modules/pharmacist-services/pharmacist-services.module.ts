import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { AuthModule } from '../auth/auth.module';
import { AuditModule } from '../audit/audit.module';
import { SecurityModule } from '../security/security.module';
import { ServiceCaseModule } from '../service-case/service-case.module';
import { ConsultationLifecycleModule } from '../consultation-lifecycle/consultation-lifecycle.module';

import {
  AssignmentAttempt,
  AssignmentOffer,
  PharmacistAvailability,
  PharmacistCapability,
  PharmacistCredential,
  PharmacistServiceProfile,
} from './entities/pharmacist.entity';
import { PharmacistEligibilityService } from './services/eligibility.service';
import { PharmacistAssignmentService } from './services/assignment.service';
import { PharmacistCaseService } from './services/pharmacist-case.service';
import { PharmacistAdminService } from './services/pharmacist-admin.service';
import { PharmacistServicesController } from './controllers/pharmacist-services.controller';
import { PharmacistAdminController } from './controllers/pharmacist-admin.controller';

/** Pharmacist domain: qualifications, ranking and professional operations. */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      PharmacistServiceProfile,
      PharmacistCredential,
      PharmacistCapability,
      PharmacistAvailability,
      AssignmentOffer,
      AssignmentAttempt,
    ]),
    AuthModule,
    AuditModule,
    SecurityModule,
    ServiceCaseModule,
    ConsultationLifecycleModule,
  ],
  controllers: [PharmacistServicesController, PharmacistAdminController],
  providers: [
    PharmacistEligibilityService,
    PharmacistAssignmentService,
    PharmacistCaseService,
    PharmacistAdminService,
  ],
  exports: [
    PharmacistEligibilityService,
    PharmacistAssignmentService,
    PharmacistCaseService,
    PharmacistAdminService,
  ],
})
export class PharmacistServicesModule {}
