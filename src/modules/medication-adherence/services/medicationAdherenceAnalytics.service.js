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
exports.MedicationAdherenceAnalyticsService = void 0;
const common_1 = require("@nestjs/common");
const medicationAdherenceQuery_service_1 = require("./medicationAdherenceQuery.service");
const adherenceScore_util_1 = require("../utils/adherenceScore.util");
const adherence_status_enum_1 = require("../enums/adherence-status.enum");
let MedicationAdherenceAnalyticsService = class MedicationAdherenceAnalyticsService {
    constructor(adherenceQueryService) {
        this.adherenceQueryService = adherenceQueryService;
    }
    async getAdherenceSummary(patientMedicationId) {
        const latestRecords = await this.adherenceQueryService.getLatestRecords(patientMedicationId, 100);
        const counts = await this.adherenceQueryService.getStatusCounts(patientMedicationId);
        const score = adherenceScore_util_1.AdherenceScoreUtil.calculateScore(counts.taken, counts.missed, counts.late);
        return {
            patient_medication_id: patientMedicationId,
            total: counts.total,
            taken: counts.taken,
            missed: counts.missed,
            late: counts.late,
            skipped: counts.skipped,
            pending: counts.pending,
            score,
            current_streak: adherenceScore_util_1.AdherenceScoreUtil.calculateCurrentStreak(latestRecords),
            level: this.determinePatientLevel(score),
        };
    }
    async getPeriodSummary(patientMedicationId, from, to) {
        const [records, counts] = await Promise.all([
            this.adherenceQueryService.getRecordsBetweenDates(patientMedicationId, from, to),
            this.adherenceQueryService.getStatusCounts(patientMedicationId, from, to),
        ]);
        const score = adherenceScore_util_1.AdherenceScoreUtil.calculateScore(counts.taken, counts.missed, counts.late);
        return {
            patient_medication_id: patientMedicationId,
            from,
            to,
            ...counts,
            score,
            current_streak: adherenceScore_util_1.AdherenceScoreUtil.calculateCurrentStreak(records),
            level: this.determinePatientLevel(score),
        };
    }
    async getWeeklyReport(patientMedicationId) {
        const to = new Date();
        const from = new Date();
        from.setDate(from.getDate() - 7);
        const records = await this.adherenceQueryService.getRecordsBetweenDates(patientMedicationId, from, to);
        const counts = await this.adherenceQueryService.getStatusCounts(patientMedicationId, from, to);
        const score = adherenceScore_util_1.AdherenceScoreUtil.calculateScore(counts.taken, counts.missed, counts.late);
        return {
            patient_medication_id: patientMedicationId,
            period: {
                type: 'last_7_days',
                from,
                to,
            },
            total: counts.total,
            taken: counts.taken,
            missed: counts.missed,
            late: counts.late,
            skipped: counts.skipped,
            pending: counts.pending,
            score,
            level: this.determinePatientLevel(score),
            daily_breakdown: this.groupByDay(records),
        };
    }
    async getMonthlyReport(patientMedicationId) {
        const to = new Date();
        const from = new Date();
        from.setDate(from.getDate() - 30);
        const records = await this.adherenceQueryService.getRecordsBetweenDates(patientMedicationId, from, to);
        const counts = await this.adherenceQueryService.getStatusCounts(patientMedicationId, from, to);
        const score = adherenceScore_util_1.AdherenceScoreUtil.calculateScore(counts.taken, counts.missed, counts.late);
        return {
            patient_medication_id: patientMedicationId,
            period: {
                type: 'last_30_days',
                from,
                to,
            },
            total: counts.total,
            taken: counts.taken,
            missed: counts.missed,
            late: counts.late,
            skipped: counts.skipped,
            pending: counts.pending,
            score,
            level: this.determinePatientLevel(score),
            daily_breakdown: this.groupByDay(records),
        };
    }
    determinePatientLevel(score) {
        if (score >= 90) {
            return 'EXCELLENT';
        }
        if (score >= 75) {
            return 'GOOD';
        }
        if (score >= 50) {
            return 'NEEDS_ATTENTION';
        }
        return 'HIGH_RISK';
    }
    groupByDay(records) {
        const result = {};
        for (const record of records) {
            const date = record.expected_at.toISOString().split('T')[0];
            if (!result[date]) {
                result[date] = {
                    date,
                    total: 0,
                    taken: 0,
                    missed: 0,
                    late: 0,
                    skipped: 0,
                    pending: 0,
                    score: 100,
                };
            }
            result[date].total++;
            if (record.status === adherence_status_enum_1.AdherenceStatus.TAKEN) {
                result[date].taken++;
            }
            if (record.status === adherence_status_enum_1.AdherenceStatus.MISSED) {
                result[date].missed++;
            }
            if (record.status === adherence_status_enum_1.AdherenceStatus.LATE) {
                result[date].late++;
            }
            if (record.status === adherence_status_enum_1.AdherenceStatus.SKIPPED) {
                result[date].skipped++;
            }
            if (record.status === adherence_status_enum_1.AdherenceStatus.PENDING) {
                result[date].pending++;
            }
            result[date].score = adherenceScore_util_1.AdherenceScoreUtil.calculateScore(result[date].taken, result[date].missed, result[date].late);
        }
        return Object.values(result).sort((a, b) => a.date.localeCompare(b.date));
    }
};
exports.MedicationAdherenceAnalyticsService = MedicationAdherenceAnalyticsService;
exports.MedicationAdherenceAnalyticsService = MedicationAdherenceAnalyticsService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [medicationAdherenceQuery_service_1.MedicationAdherenceQueryService])
], MedicationAdherenceAnalyticsService);
