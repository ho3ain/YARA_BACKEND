import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BullModule } from '@nestjs/bullmq';

import { Symptom } from '../../entities/symptom/symptom.entity';
import { SymptomCategory } from '../../entities/symptom/symptomCategory.entity';
import { SymptomAlias } from '../../entities/symptom/symptomAlias.entity';
import { SymptomPlan } from '../../entities/symptom/symptomPlan.entity';
import { SymptomPlanItem } from '../../entities/symptom/symptomPlanItem.entity';
import { SymptomLog } from '../../entities/symptom/symptomLog.entity';
import { SymptomLogItem } from '../../entities/symptom/symptomLogItem.entity';

import { SymptomCatalogService } from './services/symptomCatalog.service';
import { SymptomPlanService } from './services/symptomPlan.service';
import { SymptomLogService } from './services/symptomLog.service';

import { SymptomAggregationService } from './analytics/symptomAggregation.service';
import { SymptomTrendService } from './analytics/symptomTrend.service';
import { SymptomInsightService } from './analytics/symptomInsight.service';
import { SymptomCorrelationService } from './analytics/symptomCorrelation.service';

import { SymptomRuleEngineService } from './analytics/symptomRuleEngine.service';
import { SymptomRiskService } from './analytics/symptomRisk.service';
import { SymptomAlertService } from './analytics/symptomAlert.service';
import { SymptomRecommendationService } from './analytics/symptomRecommendation.service';

import { WeeklyHealthReportService } from './analytics/weeklyHealthReport.service';

import { SymptomWorker } from './workers/symptom.worker';
import { SymptomReminderListener } from './listener/symptomReminder.listener';

import { SymptomController } from './controllers/symptom.controller';
import { SymptomLogController } from './controllers/symptomLog.controller';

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
    ]),

    // BullModule.registerQueue({
    //   name: 'symptom-analytics',
    // }),
  ],

  controllers: [SymptomController, SymptomLogController],

  providers: [
    SymptomCatalogService,
    SymptomPlanService,
    SymptomLogService,

    SymptomAggregationService,
    SymptomTrendService,
    SymptomInsightService,
    SymptomCorrelationService,

    SymptomRuleEngineService,
    SymptomRiskService,
    SymptomAlertService,
    SymptomRecommendationService,

    WeeklyHealthReportService,

    SymptomWorker,
    SymptomReminderListener,
  ],

  exports: [
    SymptomLogService,
    SymptomPlanService,
    SymptomAggregationService,
    SymptomInsightService,
  ],
})
export class SymptomModule {}
