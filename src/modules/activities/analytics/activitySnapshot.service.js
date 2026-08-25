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
exports.ActivitySnapshotService = void 0;
const common_1 = require("@nestjs/common");
const activityAnalytics_service_1 = require("./activityAnalytics.service");
const activityStreak_service_1 = require("./activityStreak.service");
const activityBehavior_service_1 = require("../services/activityBehavior.service");
let ActivitySnapshotService = class ActivitySnapshotService {
    constructor(analytics, streak, behavior) {
        this.analytics = analytics;
        this.streak = streak;
        this.behavior = behavior;
    }
    async getSnapshot(planId) {
        const weekly = await this.analytics.getWeeklyStats(planId);
        const streak = await this.streak.calculateStreak(planId);
        const score = this.behavior.calculateScore(weekly.completedDays, 7, streak);
        const insight = this.behavior.generateInsight(score);
        return {
            weeklyStats: weekly,
            streak,
            score,
            insight,
        };
    }
};
exports.ActivitySnapshotService = ActivitySnapshotService;
exports.ActivitySnapshotService = ActivitySnapshotService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [activityAnalytics_service_1.ActivityAnalyticsService,
        activityStreak_service_1.ActivityStreakService,
        activityBehavior_service_1.ActivityBehaviorService])
], ActivitySnapshotService);
