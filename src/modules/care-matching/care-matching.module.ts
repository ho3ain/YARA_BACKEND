import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { MatchingFeatureProfile } from '../intake/entities/intake.entities';
import { NotificationModule } from '../notification/notification.module';
import { SafetyAssessment } from '../safety/entities/safety.entities';
import { SafetyModule } from '../safety/safety.module';
import { SecurityModule } from '../security/security.module';
import { CaseConversation } from '../service-case/entities/conversation.entity';
import {
  ServiceTopic,
  ServiceTypeConfig,
} from '../service-case/entities/service-catalog.entity';
import {
  CaseTimelineEntry,
  ServiceCase,
} from '../service-case/entities/service-case.entity';
import { ServiceCaseModule } from '../service-case/service-case.module';
import { MatchingController } from './controllers/matching.controller';
import { CARE_MATCHING_ENTITIES } from './entities/matching.entities';
import { AvailabilityService } from './services/availability.service';
import { DomainOutboxService } from './services/domain-outbox.service';
import { MatchingEngineService } from './services/matching-engine.service';

@Module({
  imports: [
    AuthModule,
    AuditModule,
    SecurityModule,
    NotificationModule,
    ServiceCaseModule,
    SafetyModule,
    TypeOrmModule.forFeature([
      ...CARE_MATCHING_ENTITIES,
      SafetyAssessment,
      MatchingFeatureProfile,
      ServiceTopic,
      ServiceTypeConfig,
      ServiceCase,
      CaseConversation,
      CaseTimelineEntry,
    ]),
  ],
  controllers: [MatchingController],
  providers: [AvailabilityService, DomainOutboxService, MatchingEngineService],
  exports: [AvailabilityService, DomainOutboxService, MatchingEngineService],
})
export class CareMatchingModule {}
