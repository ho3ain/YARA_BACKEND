import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { ActivityTemplate } from '../../entities/activity/activity-template.entity';
import { ActivityPlan } from '../../entities/activity/activity-plan.entity';
import { ActivityLog } from '../../entities/activity/activity-log.entity';
import { ActivityReminderLink } from '../../entities/activity/activity-reminder-link.entity';
import { ActivityLogService } from './services/activityLog.service';
import { ActivityPlanService } from './services/activityPlan.service';
import { ActivityStatsService } from './services/activityStats.service';
import { ActivityTemplateService } from './services/activityTemplate.service';
import { ActivityDailyStats } from 'src/entities/activity/activity-daily-stats.entity';
import { ReminderInteraction } from 'src/entities/activity/reminder-interaction.entity';
import { ReminderCoreModule } from '../reminder-core/reminder-core.module';
import { ActivityAggregationService } from './analytics/activityAggregation.service';
import { ActivityStreakService } from './analytics/activityStreak.service';
import { ActivityReminderListener } from './listeners/activityReminder.listener';
import { AdaptiveReminderService } from './services/adaptiveReminder.service';
import { ActivityPlanController } from './controllers/activityPlan.controller';
import { ActivityLogController } from './controllers/activityLog.controller';
import { ActivityBehaviorService } from './services/activityBehavior.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      ActivityPlan,
      ActivityLog,
      ActivityDailyStats,
      ActivityReminderLink,
      ReminderInteraction,
      ActivityTemplate,
    ]),
    ReminderCoreModule,
  ],
  controllers: [ActivityPlanController, ActivityLogController],
  providers: [
    ActivityPlanService,
    ActivityLogService,
    ActivityAggregationService,
    ActivityStreakService,
    ActivityLogService,
    AdaptiveReminderService,
    ActivityReminderListener,
    ActivityStatsService,
    ActivityTemplateService,
    ActivityBehaviorService,
  ],
  exports: [ActivityPlanService, ActivityLogService],
})
export class ActivityModule {}
