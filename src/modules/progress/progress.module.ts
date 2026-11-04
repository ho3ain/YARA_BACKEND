import { Module } from '@nestjs/common';
import { ConsentsModule } from '../consents/consents.module';
import { TypeOrmModule } from '@nestjs/typeorm';

import { ActivityLog } from '../../entities/activity/activity-log.entity';
import { MeasurementRecord } from '../../entities/measurement/measurement-record.entity';
import { MedicationAdherence } from '../../entities/medication/medication-adherence.entity';
import { PatientMedication } from '../../entities/medication/patient-medication.entity';
import { SymptomLog } from '../../entities/symptom/symptomLog.entity';
import { AuditModule } from '../audit/audit.module';
import { ConnectionModule } from '../connection/connection.module';
import { UserProfileModule } from '../userProfile/userProfile.module';
import { SecurityModule } from '../security/security.module';
import { ProgressController } from './controllers/progress.controller';
import { ProgressShareViewController } from './controllers/progress-share-view.controller';
import { ProgressPdfExportJob } from './entities/progress-pdf-export-job.entity';
import { ProgressShareAccessLog } from './entities/progress-share-access-log.entity';
import { ProgressViewConfig } from './entities/progress-view-config.entity';
import { ProgressViewShareCode } from './entities/progress-share-code.entity';
import { MailModule } from './mail/mail.module';
import { ProgressPdfRendererService } from './pdf/progress-pdf-renderer.service';
import { ProgressAccessService } from './services/progress-access.service';
import { ProgressActivityAggregationService } from './services/progress-activity-aggregation.service';
import { ProgressAggregationService } from './services/progress-aggregation.service';
import { ProgressExportService } from './services/progress-export.service';
import { ProgressMeasurementAggregationService } from './services/progress-measurement-aggregation.service';
import { ProgressMedicationAggregationService } from './services/progress-medication-aggregation.service';
import { ProgressShareCodeService } from './services/progress-share-code.service';
import { ProgressSymptomAggregationService } from './services/progress-symptom-aggregation.service';
import { ProgressViewConfigService } from './services/progress-view-config.service';
import { ProgressChartStrategyRegistry } from './utils/chart-strategies';

/**
 * ProgressModule — the Health Progress dashboard read model, its PDF export
 * and its "view online" share codes.
 *
 * Boundaries that matter when extending this module:
 *  - authorization is delegated to `PatientAccessService` (canonical self vs.
 *    caregiver model) and applied in `ProgressAccessService`, never in a
 *    controller — so a new endpoint cannot forget it;
 *  - every domain aggregation is a separate service that returns day-grouped
 *    events + charts for its tab; adding a fifth tab means adding one service
 *    and one enum entry, not editing the screen's contract;
 *  - measurement charts are produced through `ProgressChartStrategyRegistry`,
 *    which is registered here so a new catalogue metric can declare its chart
 *    without touching the aggregation service;
 *  - the PDF layer (layout builder → renderer) and the mail layer
 *    (`MAIL_TRANSPORT`) are internal to this module on purpose: they are report
 *     presentation, not shared infrastructure.
 */
@Module({
  imports: [
    SecurityModule,
    ConsentsModule,
    TypeOrmModule.forFeature([
      ProgressViewConfig,
      ProgressPdfExportJob,
      ProgressViewShareCode,
      ProgressShareAccessLog,
      // Read-only cross-domain sources. Registered here rather than reached
      // through the owning modules because those modules do not export their
      // repository tokens — a service that injects one without this list fails
      // at boot, which is exactly what the module wiring spec asserts.
      MedicationAdherence,
      PatientMedication,
      MeasurementRecord,
      ActivityLog,
      SymptomLog,
    ]),
    UserProfileModule,
    ConnectionModule,
    AuditModule,
    MailModule,
  ],
  controllers: [ProgressController, ProgressShareViewController],
  providers: [
    ProgressAccessService,
    ProgressViewConfigService,
    ProgressChartStrategyRegistry,
    ProgressMedicationAggregationService,
    ProgressMeasurementAggregationService,
    ProgressActivityAggregationService,
    ProgressSymptomAggregationService,
    ProgressAggregationService,
    ProgressShareCodeService,
    ProgressPdfRendererService,
    ProgressExportService,
  ],
  exports: [ProgressAggregationService, ProgressAccessService],
})
export class ProgressModule {}
