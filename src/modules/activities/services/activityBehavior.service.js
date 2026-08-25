"use strict";
// src/modules/activity/services/activityBehavior.service.ts
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.ActivityBehaviorService = void 0;
const common_1 = require("@nestjs/common");
let ActivityBehaviorService = class ActivityBehaviorService {
    calculateScore(completedDays, totalDays, streak) {
        const adherenceRate = totalDays === 0 ? 0 : completedDays / totalDays;
        const consistencyScore = Math.min(1, streak / 14);
        const overallScore = adherenceRate * 0.6 + consistencyScore * 0.4;
        return {
            adherenceRate,
            streak,
            consistencyScore,
            overallScore,
        };
    }
    generateInsight(score) {
        if (score.overallScore > 0.85) {
            return 'Outstanding consistency. You’re building a strong habit.';
        }
        if (score.overallScore > 0.65) {
            return 'Good momentum. Try to avoid skipped days.';
        }
        if (score.streak >= 5) {
            return 'Nice streak! Let’s extend it.';
        }
        return 'Small consistent actions create lasting habits.';
    }
};
exports.ActivityBehaviorService = ActivityBehaviorService;
exports.ActivityBehaviorService = ActivityBehaviorService = __decorate([
    (0, common_1.Injectable)()
], ActivityBehaviorService);
