"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.PatientRiskTimelineService = void 0;
const common_1 = require("@nestjs/common");
let PatientRiskTimelineService = class PatientRiskTimelineService {
    buildTimeline(records) {
        return records.map((r) => ({
            timestamp: r.recorded_at,
            risk_level: this.computeRisk(r),
        }));
    }
    computeRisk(record) {
        if (record.normalized_value > 180)
            return 'HIGH';
        if (record.normalized_value > 140)
            return 'ELEVATED';
        return 'NORMAL';
    }
};
exports.PatientRiskTimelineService = PatientRiskTimelineService;
exports.PatientRiskTimelineService = PatientRiskTimelineService = __decorate([
    (0, common_1.Injectable)()
], PatientRiskTimelineService);
