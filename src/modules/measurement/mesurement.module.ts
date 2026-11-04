import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { MeasurementDefinition } from '../../entities/measurement/measurement-definition.entity';
import { MeasurementPlan } from '../../entities/measurement/measurement-plan.entity';
import { MeasurementRecipient } from '../../entities/measurement/measurement-recipient.entity';
import { MeasurementRecordComponent } from '../../entities/measurement/measurement-record-component.entity';
import { MeasurementRecord } from '../../entities/measurement/measurement-record.entity';
import { MeasurementUnit } from '../../entities/measurement/measurement-unit.entity';
import { AuditModule } from '../audit/audit.module';
import { ReminderCoreModule } from '../reminder-core/reminder-core.module';
import { UserProfileModule } from '../userProfile/userProfile.module';
import { SecurityModule } from '../security/security.module';
import { MeasurementAnalyticsService } from './analytics/measurementAnalytics.service';
import { MeasurementCatalogController } from './controllers/measurementCatalog.controller';
import { MeasurementPlanController } from './controllers/measurementPlan.controller';
import { MeasurementRecordController } from './controllers/measurementRecord.controller';
import { MeasurementRecordService } from './services/MeasurementRecord.service';
import { MeasurementCatalogService } from './services/measurementCatalog.service';
import { MeasurementPlanService } from './services/measurementPlan.service';
import { MeasurementRecipientService } from './services/measurementRecipient.service';
import { MeasurementSubjectService } from './services/measurementSubject.service';
import { MeasurementUnitConversionService } from './services/measurementUnitConversion.service';
import { MeasurementValidationService } from './services/measurementValidation.service';

import { MeasurementAnalyticsController } from './controllers/measurementAnalytics.controller';

@Module({
  imports: [
    SecurityModule,
    TypeOrmModule.forFeature([
      MeasurementRecord,
      MeasurementRecordComponent,
      MeasurementDefinition,
      MeasurementPlan,
      MeasurementRecipient,
      MeasurementUnit,
    ]),
    UserProfileModule,
    ReminderCoreModule,
    AuditModule,
  ],
  providers: [
    MeasurementRecipientService,
    MeasurementSubjectService,
    MeasurementPlanService,
    MeasurementRecordService,
    MeasurementValidationService,
    MeasurementUnitConversionService,
    MeasurementCatalogService,
    MeasurementAnalyticsService,
  ],
  controllers: [
    MeasurementRecordController,
    MeasurementCatalogController,
    MeasurementPlanController,
    MeasurementAnalyticsController,
  ],
  exports: [
    MeasurementPlanService,
    MeasurementRecordService,
    MeasurementCatalogService,
    MeasurementAnalyticsService,
  ],
})
export class MeasurementModule {}
