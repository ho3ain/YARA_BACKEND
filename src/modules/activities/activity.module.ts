import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ActivityDailyStats } from '../../entities/activity/activity-daily-stats.entity';
import { ActivityLog } from '../../entities/activity/activity-log.entity';
import { ActivityPlan } from '../../entities/activity/activity-plan.entity';
import { ActivityReminderLink } from '../../entities/activity/activity-reminder-link.entity';
import { ActivityTemplate } from '../../entities/activity/activity-template.entity';
import { ReminderInteraction } from '../../entities/activity/reminder-interaction.entity';
import { ReminderOccurrence } from '../../entities/reminder/reminder-occurrence.entity';
import { ReminderCoreModule } from '../reminder-core/reminder-core.module';
import { UserProfileModule } from '../userProfile/userProfile.module';
import { AuditModule } from '../audit/audit.module';
import { ActivityAggregationService } from './analytics/activityAggregation.service';
import { ActivityStreakService } from './analytics/activityStreak.service';
import { ActivityLogController } from './controllers/activityLog.controller';
import { ActivityPlanController } from './controllers/activityPlan.controller';
import { ActivityLogService } from './services/activityLog.service';
import { ActivityPlanService } from './services/activityPlan.service';
import { ActivityStatsService } from './services/activityStats.service';
import { ActivitySubjectService } from './services/activitySubject.service';
import { ActivityTemplateService } from './services/activityTemplate.service';

import { ActivityTemplateController } from './controllers/activityTemplate.controller';
import { ActivityAnalyticsController } from './controllers/activityAnalytics.controller';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      ActivityPlan,
      ActivityLog,
      ActivityDailyStats,
      ActivityReminderLink,
      ReminderInteraction,
      ActivityTemplate,
      ReminderOccurrence,
    ]),
    UserProfileModule,
    AuditModule,
    ReminderCoreModule,
  ],
  controllers: [
    ActivityPlanController,
    ActivityLogController,
    ActivityTemplateController,
    ActivityAnalyticsController,
  ],
  providers: [
    ActivityPlanService,
    ActivityLogService,
    ActivityAggregationService,
    ActivityStreakService,
    ActivityStatsService,
    ActivityTemplateService,
    ActivitySubjectService,
  ],
  exports: [
    ActivityPlanService,
    ActivityLogService,
    ActivityAggregationService,
  ],
})
export class ActivityModule {}
