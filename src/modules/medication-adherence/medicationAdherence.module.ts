import { Module } from '@nestjs/common';
import { SecurityModule } from '../security/security.module';
import { TypeOrmModule } from '@nestjs/typeorm';
import { MedicationAdherence } from '../../entities/medication/medication-adherence.entity';
import { MedicationPlan } from '../../entities/medication/medication-plan.entity';
import { MedicationIntakeLog } from '../../entities/medication/medication-intake-log.entity';
import { PatientMedication } from '../../entities/medication/patient-medication.entity';

import { MedicationAdherenceSyncService } from './services/medicationAdherence.service';
import { MedicationAdherenceAnalyticsService } from './services/medicationAdherenceAnalytics.service';
import { MedicationAdherenceQueryService } from './services/medicationAdherenceQuery.service';
import { MedicationAdherenceSchedulerService } from './services/medicationAdherenceScheduler.service';
import { MedicationOccurrenceReconciliationService } from './services/medicationOccurrenceReconciliation.service';
import { MedicationAdherenceAccessService } from './services/medicationAdherenceAccess.service';
import { UserProfileModule } from '../userProfile/userProfile.module';

import { MedicationAdherenceController } from './controllers/medicationAdherence.controller';

@Module({
  imports: [
    SecurityModule,
    TypeOrmModule.forFeature([
      MedicationAdherence,
      MedicationPlan,
      MedicationIntakeLog,
      PatientMedication,
    ]),
    UserProfileModule,
  ],

  controllers: [MedicationAdherenceController],

  providers: [
    MedicationAdherenceSyncService,
    MedicationAdherenceAnalyticsService,
    MedicationAdherenceQueryService,
    MedicationAdherenceSchedulerService,
    MedicationOccurrenceReconciliationService,
    MedicationAdherenceAccessService,
  ],

  exports: [
    MedicationAdherenceSyncService,
    MedicationAdherenceAnalyticsService,
    MedicationOccurrenceReconciliationService,
  ],
})
export class MedicationAdherenceModule {}
