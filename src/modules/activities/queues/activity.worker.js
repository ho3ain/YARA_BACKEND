"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.ActivityWorker = void 0;
const bullmq_1 = require("@nestjs/bullmq");
const activityAggregation_service_1 = require("../analytics/activityAggregation.service");
const adaptiveReminder_service_1 = require("../services/adaptiveReminder.service");
let ActivityWorker = class ActivityWorker extends bullmq_1.WorkerHost {
    constructor(aggregationService, adaptiveReminderService) {
        super();
        this.aggregationService = aggregationService;
        this.adaptiveReminderService = adaptiveReminderService;
    }
    async process(job) {
        switch (job.name) {
            /**
             * ✅ When a log is created
             * - run aggregation
             * - analyze behavior
             */
            case 'activity-log-created': {
                const { activity_plan_id, date } = job.data;
                if (activity_plan_id && date) {
                    await this.aggregationService.aggregate(activity_plan_id, date);
                }
                if (activity_plan_id) {
                    await this.adaptiveReminderService.analyzeBehavior(activity_plan_id);
                }
                break;
            }
            /**
             * ✅ After processing completed
             * (kept for future extensibility)
             */
            case 'activity-log-processed': {
                const { planId, date } = job.data;
                if (planId && date) {
                    await this.aggregationService.aggregate(planId, date);
                }
                break;
            }
            default:
                break;
        }
    }
};
exports.ActivityWorker = ActivityWorker;
exports.ActivityWorker = ActivityWorker = __decorate([
    (0, bullmq_1.Processor)('activity-processing'),
    __metadata("design:paramtypes", [activityAggregation_service_1.ActivityAggregationService,
        adaptiveReminder_service_1.AdaptiveReminderService])
], ActivityWorker);
