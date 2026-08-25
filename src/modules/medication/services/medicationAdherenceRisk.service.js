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
exports.MedicationAdherenceRiskService = void 0;
const common_1 = require("@nestjs/common");
const medicationAdherenceAnalytics_service_1 = require("../../medication-adherence/services/medicationAdherenceAnalytics.service");
let MedicationAdherenceRiskService = class MedicationAdherenceRiskService {
    constructor(adherenceAnalytics) {
        this.adherenceAnalytics = adherenceAnalytics;
    }
    async evaluateRisk(patientMedicationId) {
        const to = new Date();
        const from = new Date(to.getTime() - 14 * 24 * 60 * 60 * 1000);
        const summary = await this.adherenceAnalytics.getPeriodSummary(patientMedicationId, from, to);
        let risk = summary.score < 60 ? 'HIGH' : summary.score < 80 ? 'MEDIUM' : 'LOW';
        if (summary.current_streak === 0 && summary.total > 0)
            risk = 'HIGH';
        return {
            patient_medication_id: patientMedicationId,
            adherence_rate: summary.score / 100,
            total_occurrences: summary.total,
            missed_doses: summary.missed,
            late_doses: summary.late,
            skipped_doses: summary.skipped,
            risk_level: risk,
            current_streak: summary.current_streak,
        };
    }
};
exports.MedicationAdherenceRiskService = MedicationAdherenceRiskService;
exports.MedicationAdherenceRiskService = MedicationAdherenceRiskService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [medicationAdherenceAnalytics_service_1.MedicationAdherenceAnalyticsService])
], MedicationAdherenceRiskService);
