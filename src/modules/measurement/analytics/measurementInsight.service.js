"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.MeasurementInsightService = void 0;
const common_1 = require("@nestjs/common");
let MeasurementInsightService = class MeasurementInsightService {
    generateBPInsight(sysTrend, diaTrend) {
        const last = sysTrend[sysTrend.length - 1];
        const first = sysTrend[0];
        if (last > first + 15)
            return 'Blood pressure trend increasing';
        if (last < first - 15)
            return 'Blood pressure improving';
        return 'Blood pressure stable';
    }
    generateWeightInsight(values) {
        const last = values[values.length - 1];
        const prev = values[0];
        const diff = last - prev;
        if (diff > 3)
            return 'Rapid weight gain detected';
        if (diff < -3)
            return 'Significant weight loss detected';
        return 'Weight stable';
    }
};
exports.MeasurementInsightService = MeasurementInsightService;
exports.MeasurementInsightService = MeasurementInsightService = __decorate([
    (0, common_1.Injectable)()
], MeasurementInsightService);
