import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { MedicalAuditLog } from '../../entities/audit/medical-audit-log.entity';
import { ConsentGrant } from './entities/consent-grant.entity';
import { ConsentsController } from './controllers/consents.controller';
import { ConsentService } from './services/consent.service';
import { RelationshipConsent } from './entities/relationship-consent.entity';
import { RelationshipConsentService } from './services/relationship-consent.service';
import { RelationshipConsentController } from './controllers/relationship-consent.controller';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { HealthDataConsentGuard } from './guards/health-data-consent.guard';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      ConsentGrant,
      MedicalAuditLog,
      RelationshipConsent,
    ]),
    AuditModule,
    AuthModule,
  ],
  controllers: [ConsentsController, RelationshipConsentController],
  providers: [
    ConsentService,
    HealthDataConsentGuard,
    RelationshipConsentService,
  ],
  exports: [ConsentService, HealthDataConsentGuard],
})
export class ConsentsModule {}
