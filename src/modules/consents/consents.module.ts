import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { MedicalAuditLog } from '../../entities/audit/medical-audit-log.entity';
import { ConsentGrant } from './entities/consent-grant.entity';
import { ConsentsController } from './controllers/consents.controller';
import { ConsentService } from './services/consent.service';
import { HealthDataConsentGuard } from './guards/health-data-consent.guard';

@Module({
  imports: [TypeOrmModule.forFeature([ConsentGrant, MedicalAuditLog])],
  controllers: [ConsentsController],
  providers: [ConsentService, HealthDataConsentGuard],
  exports: [ConsentService, HealthDataConsentGuard],
})
export class ConsentsModule {}
