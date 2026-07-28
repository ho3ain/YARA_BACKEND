import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { MeasurementRecipient } from '../../entities/measurement/measurement-recipient.entity';
import { MeasurementPlan } from '../../entities/measurement/measurement-plan.entity';
import { MeasurementRecord } from '../../entities/measurement/measurement-record.entity';
import { MeasurementRecordComponent } from '../../entities/measurement/measurement-record-component.entity';

import { ReminderCoreService } from '../reminder-core/services/reminderCore.service';
import { NotificationModule } from '../notification/notification.module';

import { MeasurementRecipientService } from './services/measurementRecipient.service';
import { MeasurementPlanService } from './services/measurementPlan.service';
import { MeasurementValidationService } from './services/measurementValidation.service';
import { MeasurementUnitConversionService } from './services/measurementUnitConversion.service';
import { MeasurementCatalogService } from './services/measurementCatalog.service';
import { MeasurementAnalyticsService } from './analytics/measurementAnalytics.service';
import { MeasurementMedicalRuleService } from './services/measurementMedicalRule.service';
import { MeasurementAlertService } from './services/measurementAlert.service';

import { MeasurementRecordController } from './controllers/measurementRecord.controller';
import { MeasurementCatalogController } from './controllers/measurementCatalog.controller';
import { MeasurementPlanController } from './controllers/measurementPlan.controller';
import { SecurityModule } from '../security/security.module';
import { QueueModule } from '../queue/queue.module';
import { MeasurementAlertProcessor } from './processors/measurementAlert.processor';
import { AuditModule } from '../audit/audit.module';
import { MeasurementRecordService } from './services/MeasurementRecord.service';
import { MeasurementDefinition } from '../../entities/measurement/measurement-definition.entity';
import { MeasurementUnit } from '../../entities/measurement/measurement-unit.entity';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      MeasurementRecord,
      MeasurementRecordComponent,
      MeasurementDefinition,
      MeasurementPlan,
      MeasurementRecipient,
      MeasurementUnit,
    ]),
    QueueModule,
    SecurityModule,
    AuditModule,
    TypeOrmModule.forFeature([
      MeasurementRecipient,
      MeasurementPlan,
      MeasurementRecord,
      MeasurementRecordComponent,
    ]),
    NotificationModule,
  ],
  providers: [
    MeasurementAlertProcessor,
    MeasurementRecipientService,
    MeasurementPlanService,
    MeasurementRecordService,
    MeasurementValidationService,
    MeasurementUnitConversionService,
    MeasurementCatalogService,
    MeasurementAnalyticsService,
    MeasurementMedicalRuleService,
    MeasurementAlertService,
    ReminderCoreService,
  ],
  controllers: [
    MeasurementRecordController,
    MeasurementCatalogController,
    MeasurementPlanController,
  ],
})
export class MeasurementModule {}
