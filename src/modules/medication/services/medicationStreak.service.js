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
var MedicationStreakService_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.MedicationStreakService = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const medication_streak_entity_1 = require("../../../entities/medication/medication-streak.entity");
let MedicationStreakService = MedicationStreakService_1 = class MedicationStreakService {
    constructor(streakRepo) {
        this.streakRepo = streakRepo;
    }
    async recordDose(patientMedicationId, takenAt) {
        const currentDay = this.toUtcDateOnly(takenAt);
        let streak = await this.streakRepo.findOne({
            where: { patient_medication_id: patientMedicationId },
        });
        if (!streak) {
            streak = this.streakRepo.create({
                patient_medication_id: patientMedicationId,
                current_streak: 1,
                longest_streak: 1,
                last_taken_date: currentDay,
            });
            return this.streakRepo.save(streak);
        }
        if (streak.last_taken_date) {
            const prevDay = this.toUtcDateOnly(streak.last_taken_date);
            const diffDays = this.dayDiff(prevDay, currentDay);
            if (diffDays < 0) {
                return streak;
            }
            if (diffDays === 1) {
                streak.current_streak += 1;
            }
            else if (diffDays > 1) {
                streak.current_streak = 1;
            }
        }
        else {
            streak.current_streak = 1;
        }
        if (streak.current_streak > streak.longest_streak) {
            streak.longest_streak = streak.current_streak;
        }
        streak.last_taken_date = currentDay;
        return this.streakRepo.save(streak);
    }
    async getStreak(patientMedicationId) {
        return this.streakRepo.findOne({
            where: { patient_medication_id: patientMedicationId },
        });
    }
    toUtcDateOnly(value) {
        return new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate()));
    }
    dayDiff(from, to) {
        return Math.round((to.getTime() - from.getTime()) / MedicationStreakService_1.MS_PER_DAY);
    }
};
exports.MedicationStreakService = MedicationStreakService;
MedicationStreakService.MS_PER_DAY = 24 * 60 * 60 * 1000;
exports.MedicationStreakService = MedicationStreakService = MedicationStreakService_1 = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, typeorm_1.InjectRepository)(medication_streak_entity_1.MedicationStreak)),
    __metadata("design:paramtypes", [typeorm_2.Repository])
], MedicationStreakService);
