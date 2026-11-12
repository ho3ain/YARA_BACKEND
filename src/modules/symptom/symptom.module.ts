import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { Symptom } from '../../entities/symptom/symptom.entity';
import { SymptomCategory } from '../../entities/symptom/symptomCategory.entity';
import { SymptomAlias } from '../../entities/symptom/symptomAlias.entity';
import { SymptomPlan } from '../../entities/symptom/symptomPlan.entity';
import { SymptomPlanItem } from '../../entities/symptom/symptomPlanItem.entity';
import { SymptomLog } from '../../entities/symptom/symptomLog.entity';
import { SymptomLogItem } from '../../entities/symptom/symptomLogItem.entity';
import { SymptomReminderLink } from '../../entities/symptom/symptom-reminder-link.entity';

import { PatientSymptom } from '../../entities/tracking/patient-symptom.entity';
import { PatientHealthLog } from '../../entities/tracking/patient-health-log.entity';
import { Patient } from '../../entities/user-profiles/patient.entity';

import { SymptomCatalogService } from './services/symptomCatalog.service';
import { SymptomPlanService } from './services/symptomPlan.service';
import { SymptomLogService } from './services/symptomLog.service';
import { SymptomSubjectService } from './services/symptomSubject.service';
import { SymptomLegacyMappingService } from './services/symptomLegacyMapping.service';

import { SymptomAggregationService } from './analytics/symptomAggregation.service';
import { SymptomTrendService } from './analytics/symptomTrend.service';
import { SymptomInsightService } from './analytics/symptomInsight.service';
import { SymptomCorrelationService } from './analytics/symptomCorrelation.service';
import { SymptomRuleEngineService } from './analytics/symptomRuleEngine.service';
import { SymptomRiskService } from './analytics/symptomRisk.service';
import { SymptomAlertService } from './analytics/symptomAlert.service';
import { SymptomRecommendationService } from './analytics/symptomRecommendation.service';
import { WeeklyHealthReportService } from './analytics/weeklyHealthReport.service';

import { SymptomController } from './controllers/symptom.controller';
import { SymptomLogController } from './controllers/symptomLog.controller';
import { SymptomAnalyticsController } from './controllers/symptomAnalytics.controller';

import { ReminderCoreModule } from '../reminder-core/reminder-core.module';
import { UserProfileModule } from '../userProfile/userProfile.module';
import { AuditModule } from '../audit/audit.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Symptom,
      SymptomCategory,
      SymptomAlias,
      SymptomPlan,
      SymptomPlanItem,
      SymptomLog,
      SymptomLogItem,
      SymptomReminderLink,
      PatientSymptom,
      PatientHealthLog,
      Patient,
    ]),

    ReminderCoreModule,
    UserProfileModule,
    AuditModule,
  ],

  controllers: [
    SymptomController,
    SymptomLogController,
    SymptomAnalyticsController,
  ],

  providers: [
    // Core
    SymptomCatalogService,
    SymptomPlanService,
    SymptomLogService,
    SymptomSubjectService,
    SymptomLegacyMappingService,

    // Analytics
    SymptomAggregationService,
    SymptomTrendService,
    SymptomInsightService,
    SymptomCorrelationService,
    SymptomRuleEngineService,
    SymptomRiskService,
    SymptomAlertService,
    SymptomRecommendationService,
    WeeklyHealthReportService,
  ],

  exports: [
    SymptomLogService,
    SymptomPlanService,
    SymptomAggregationService,
    SymptomInsightService,
  ],
})
export class SymptomModule {}
