"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.ActivityModule = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const activity_daily_stats_entity_1 = require("../../entities/activity/activity-daily-stats.entity");
const activity_log_entity_1 = require("../../entities/activity/activity-log.entity");
const activity_plan_entity_1 = require("../../entities/activity/activity-plan.entity");
const activity_reminder_link_entity_1 = require("../../entities/activity/activity-reminder-link.entity");
const activity_template_entity_1 = require("../../entities/activity/activity-template.entity");
const reminder_interaction_entity_1 = require("../../entities/activity/reminder-interaction.entity");
const reminder_occurrence_entity_1 = require("../../entities/reminder/reminder-occurrence.entity");
const reminder_core_module_1 = require("../reminder-core/reminder-core.module");
const userProfile_module_1 = require("../userProfile/userProfile.module");
const activityAggregation_service_1 = require("./analytics/activityAggregation.service");
const activityStreak_service_1 = require("./analytics/activityStreak.service");
const activityLog_controller_1 = require("./controllers/activityLog.controller");
const activityPlan_controller_1 = require("./controllers/activityPlan.controller");
const activityLog_service_1 = require("./services/activityLog.service");
const activityPlan_service_1 = require("./services/activityPlan.service");
const activityStats_service_1 = require("./services/activityStats.service");
const activitySubject_service_1 = require("./services/activitySubject.service");
const activityTemplate_service_1 = require("./services/activityTemplate.service");
let ActivityModule = class ActivityModule {
};
exports.ActivityModule = ActivityModule;
exports.ActivityModule = ActivityModule = __decorate([
    (0, common_1.Module)({
        imports: [
            typeorm_1.TypeOrmModule.forFeature([
                activity_plan_entity_1.ActivityPlan,
                activity_log_entity_1.ActivityLog,
                activity_daily_stats_entity_1.ActivityDailyStats,
                activity_reminder_link_entity_1.ActivityReminderLink,
                reminder_interaction_entity_1.ReminderInteraction,
                activity_template_entity_1.ActivityTemplate,
                reminder_occurrence_entity_1.ReminderOccurrence,
            ]),
            userProfile_module_1.UserProfileModule,
            reminder_core_module_1.ReminderCoreModule,
        ],
        controllers: [activityPlan_controller_1.ActivityPlanController, activityLog_controller_1.ActivityLogController],
        providers: [
            activityPlan_service_1.ActivityPlanService,
            activityLog_service_1.ActivityLogService,
            activityAggregation_service_1.ActivityAggregationService,
            activityStreak_service_1.ActivityStreakService,
            activityStats_service_1.ActivityStatsService,
            activityTemplate_service_1.ActivityTemplateService,
            activitySubject_service_1.ActivitySubjectService,
        ],
        exports: [
            activityPlan_service_1.ActivityPlanService,
            activityLog_service_1.ActivityLogService,
            activityAggregation_service_1.ActivityAggregationService,
        ],
    })
], ActivityModule);
