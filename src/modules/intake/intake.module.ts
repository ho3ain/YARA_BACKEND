import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { SecurityModule } from '../security/security.module';
import { ServiceCaseModule } from '../service-case/service-case.module';
import { Patient } from '../../entities/user-profiles/patient.entity';
import { Caregiver } from '../../entities/user-profiles/caregiver.entity';
import { Connection } from '../connection/entities/connection.entity';
import { RelationshipConsent } from '../consents/entities/relationship-consent.entity';
import {
  ServicePolicy,
  ServiceTopic,
  ServiceTypeConfig,
} from '../service-case/entities/service-catalog.entity';
import {
  CaseAttachment,
  CaseConsent,
  ServiceCase,
} from '../service-case/entities/service-case.entity';
import {
  DataAccessRequest,
  DataSharingGrant,
} from '../data-sharing/entities/data-sharing.entities';
import { MedicalAuditLog } from '../../entities/audit/medical-audit-log.entity';
import { INTAKE_ENTITIES } from './entities/intake.entities';
import {
  ClinicalAiBoundaryService,
  ClinicalRuleEngineService,
} from './services/clinical-rule-engine.service';
import { DomainIsolationService } from './services/domain-isolation.service';
import { IntakeGovernanceService } from './services/intake-governance.service';
import { IntakeRuntimeService } from './services/intake-runtime.service';
import { RetentionGovernanceService } from './services/retention-governance.service';
import { IntakePatientController } from './controllers/intake-patient.controller';
import { IntakeAdminController } from './controllers/intake-admin.controller';
import { IntakeClinicalReviewController } from './controllers/intake-clinical-review.controller';

@Module({
  imports: [
    AuthModule,
    AuditModule,
    SecurityModule,
    ServiceCaseModule,
    TypeOrmModule.forFeature([
      ...INTAKE_ENTITIES,
      ServiceTopic,
      ServiceTypeConfig,
      ServicePolicy,
      ServiceCase,
      CaseAttachment,
      CaseConsent,
      DataAccessRequest,
      DataSharingGrant,
      MedicalAuditLog,
      Patient,
      Caregiver,
      Connection,
      RelationshipConsent,
    ]),
  ],
  controllers: [
    IntakePatientController,
    IntakeAdminController,
    IntakeClinicalReviewController,
  ],
  providers: [
    ClinicalRuleEngineService,
    ClinicalAiBoundaryService,
    DomainIsolationService,
    IntakeGovernanceService,
    IntakeRuntimeService,
    RetentionGovernanceService,
  ],
  exports: [
    ClinicalRuleEngineService,
    ClinicalAiBoundaryService,
    DomainIsolationService,
    IntakeGovernanceService,
    IntakeRuntimeService,
    RetentionGovernanceService,
  ],
})
export class IntakeModule {}
