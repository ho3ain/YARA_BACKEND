import { ProviderPublicProfileService } from './provider-public-profile.service';
import {
  ProviderPublicProfileOwnerController,
  ProviderPublicDirectoryController,
} from './provider-public-profile.controller';
import { ProviderDelegationService } from './provider-delegation.service';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { AuditModule } from '../audit/audit.module';
import { SecurityModule } from '../security/security.module';
import { ServiceCaseModule } from '../service-case/service-case.module';
import { PROVIDER_ENTITIES } from './provider.entities';
import {
  ProviderRegistrationController,
  ProviderCatalogController,
  ProviderApplicantCatalogController,
  ProviderReviewController,
  ProviderServicesController,
  ProviderActivityController,
  ProviderDelegationController,
} from './provider.controller';
import { ProviderGovernanceController } from './provider-governance.controller';
import { ProviderGovernanceService } from './provider-governance.service';
import { ProviderFoundationService } from './provider.service';

@Module({
  imports: [
    AuthModule,
    AuditModule,
    SecurityModule,
    ServiceCaseModule,
    TypeOrmModule.forFeature(PROVIDER_ENTITIES),
  ],
  controllers: [
    ProviderRegistrationController,
    ProviderReviewController,
    ProviderServicesController,
    ProviderActivityController,
    ProviderDelegationController,
    ProviderPublicProfileOwnerController,
    ProviderPublicDirectoryController,
    ProviderCatalogController,
    ProviderApplicantCatalogController,
    ProviderGovernanceController,
  ],
  providers: [
    ProviderFoundationService,
    ProviderDelegationService,
    ProviderPublicProfileService,
    ProviderGovernanceService,
  ],
  exports: [ProviderFoundationService, ProviderGovernanceService],
})
export class ProviderFoundationModule {}
