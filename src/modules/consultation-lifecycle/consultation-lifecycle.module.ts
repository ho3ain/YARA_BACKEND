import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module';
import { SecurityModule } from '../security/security.module';
import { ServiceCaseModule } from '../service-case/service-case.module';
import { ConsultationLifecyclePatientController } from './controllers/patient.controller';
import { ConsultationLifecycleProviderController } from './controllers/provider.controller';
import { ConsultationLifecycleAdminController } from './controllers/admin.controller';
import { ConsultationLifecycleService } from './services/lifecycle.service';
import { ConsultationLifecycleScheduler } from './services/lifecycle-scheduler.service';

@Module({
  imports: [AuthModule, SecurityModule, ServiceCaseModule],
  controllers: [
    ConsultationLifecyclePatientController,
    ConsultationLifecycleProviderController,
    ConsultationLifecycleAdminController,
  ],
  providers: [ConsultationLifecycleService, ConsultationLifecycleScheduler],
  exports: [ConsultationLifecycleService],
})
export class ConsultationLifecycleModule {}
