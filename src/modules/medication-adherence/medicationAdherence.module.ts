import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ScheduleModule } from '@nestjs/schedule';

import { MedicationAdherence } from '../../entities/medication/medication-adherence.entity';
import { MedicationPlan } from '../../entities/medication/medication-plan.entity';
import { MedicationInventory } from '../../entities/medication/medication-inventory.entity';

import { MedicationAdherenceSyncService } from './services/medicationAdherence.service';
import { MedicationAdherenceAnalyticsService } from './services/medicationAdherenceAnalytics.service';
import { MedicationAdherenceQueryService } from './services/medicationAdherenceQuery.service';
import { MedicationAdherenceSchedulerService } from './services/medicationAdherenceScheduler.service';

import { MedicationAdherenceController } from './controllers/medicationAdherence.controller';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      MedicationAdherence,
      MedicationPlan,
      MedicationInventory,
    ]),
    ScheduleModule.forRoot(),
  ],

  controllers: [MedicationAdherenceController],

  providers: [
    MedicationAdherenceSyncService,
    MedicationAdherenceAnalyticsService,
    MedicationAdherenceQueryService,
    MedicationAdherenceSchedulerService,
  ],

  exports: [
    MedicationAdherenceSyncService,
    MedicationAdherenceAnalyticsService,
  ],
})
export class MedicationAdherenceModule {}
