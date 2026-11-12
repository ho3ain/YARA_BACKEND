import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module';
import { SecurityModule } from '../security/security.module';
import { ServiceCaseModule } from '../service-case/service-case.module';
import { ConsultationLifecyclePatientController } from './controllers/patient.controller';
import { ConsultationLifecycleProviderController } from './controllers/provider.controller';
import { ConsultationLifecycleAdminController } from './controllers/admin.controller';
import { ConsultationLifecycleService } from './services/lifecycle.service';
import { ConsultationLifecycleScheduler } from './services/lifecycle-scheduler.service';
import { PharmacistEligibilityService } from '../pharmacist-services/services/eligibility.service';

@Module({
  imports: [AuthModule, SecurityModule, ServiceCaseModule],
  controllers: [
    ConsultationLifecyclePatientController,
    ConsultationLifecycleProviderController,
    ConsultationLifecycleAdminController,
  ],
  providers: [
    ConsultationLifecycleService,
    ConsultationLifecycleScheduler,
    PharmacistEligibilityService,
  ],
  exports: [ConsultationLifecycleService],
})
export class ConsultationLifecycleModule {}
