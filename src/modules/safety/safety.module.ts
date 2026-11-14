import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { DataSharingGrant } from '../data-sharing/entities/data-sharing.entities';
import {
  IntakeAnswer,
  IntakeSession,
  SupportedCountry,
} from '../intake/entities/intake.entities';
import { IntakeModule } from '../intake/intake.module';
import { SecurityModule } from '../security/security.module';
import { ServiceTopic } from '../service-case/entities/service-catalog.entity';
import {
  CaseTimelineEntry,
  ServiceCase,
} from '../service-case/entities/service-case.entity';
import { SafetyController } from './controllers/safety.controller';
import { SAFETY_ENTITIES } from './entities/safety.entities';
import { SafetyEvaluatorService } from './services/safety-evaluator.service';
import { SafetyGovernanceService } from './services/safety-governance.service';

@Module({
  imports: [
    AuthModule,
    AuditModule,
    SecurityModule,
    IntakeModule,
    TypeOrmModule.forFeature([
      ...SAFETY_ENTITIES,
      IntakeSession,
      IntakeAnswer,
      SupportedCountry,
      ServiceTopic,
      ServiceCase,
      CaseTimelineEntry,
      DataSharingGrant,
    ]),
  ],
  controllers: [SafetyController],
  providers: [SafetyEvaluatorService, SafetyGovernanceService],
  exports: [SafetyEvaluatorService, SafetyGovernanceService],
})
export class SafetyModule {}
