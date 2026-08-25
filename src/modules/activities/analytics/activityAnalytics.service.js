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
var __param = (this && this.__param) || function (paramIndex, decorator) {
    return function (target, key) { decorator(target, key, paramIndex); }
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.ActivityAnalyticsService = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const activity_daily_stats_entity_1 = require("../../../entities/activity/activity-daily-stats.entity");
let ActivityAnalyticsService = class ActivityAnalyticsService {
    constructor(statsRepo) {
        this.statsRepo = statsRepo;
    }
    async getWeeklyStats(planId) {
        const end = new Date();
        const start = new Date();
        start.setDate(end.getDate() - 7);
        const stats = await this.statsRepo.find({
            where: {
                activity_plan_id: planId,
                date: (0, typeorm_2.Between)(start.toISOString().split('T')[0], end.toISOString().split('T')[0]),
            },
            order: { date: 'ASC' },
        });
        const total = stats.reduce((sum, s) => sum + Number(s.total_value || 0), 0);
        const completedDays = stats.filter((s) => s.completed).length;
        return {
            totalValue: total,
            completedDays,
            completionRate: stats.length === 0 ? 0 : completedDays / stats.length,
            stats,
        };
    }
};
exports.ActivityAnalyticsService = ActivityAnalyticsService;
exports.ActivityAnalyticsService = ActivityAnalyticsService = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, typeorm_1.InjectRepository)(activity_daily_stats_entity_1.ActivityDailyStats)),
    __metadata("design:paramtypes", [typeorm_2.Repository])
], ActivityAnalyticsService);
