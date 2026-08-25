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
exports.ActivityStreakService = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const activity_daily_stats_entity_1 = require("../../../entities/activity/activity-daily-stats.entity");
const activity_plan_entity_1 = require("../../../entities/activity/activity-plan.entity");
let ActivityStreakService = class ActivityStreakService {
    constructor(statsRepo, planRepo) {
        this.statsRepo = statsRepo;
        this.planRepo = planRepo;
    }
    async calculateStreak(planId) {
        const plan = await this.planRepo.findOne({ where: { id: planId } });
        if (!plan?.active)
            return 0;
        const stats = await this.statsRepo.find({
            where: { activity_plan_id: planId },
            order: { date: 'DESC' },
        });
        let streak = 0;
        let previous = null;
        for (const stat of stats) {
            if (!stat.completed || stat.missed_count > 0)
                break;
            const current = new Date(`${stat.date}T00:00:00Z`);
            if (previous) {
                const days = (previous.getTime() - current.getTime()) / 86400000;
                if (days !== 1)
                    break;
            }
            streak++;
            previous = current;
        }
        return streak;
    }
};
exports.ActivityStreakService = ActivityStreakService;
exports.ActivityStreakService = ActivityStreakService = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, typeorm_1.InjectRepository)(activity_daily_stats_entity_1.ActivityDailyStats)),
    __param(1, (0, typeorm_1.InjectRepository)(activity_plan_entity_1.ActivityPlan)),
    __metadata("design:paramtypes", [typeorm_2.Repository,
        typeorm_2.Repository])
], ActivityStreakService);
