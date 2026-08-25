"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.MeasurementRiskService = void 0;
const common_1 = require("@nestjs/common");
let MeasurementRiskService = class MeasurementRiskService {
    hypertensionRisk(sys, dia) {
        const avgSys = sys.reduce((a, b) => a + b, 0) / sys.length;
        const avgDia = dia.reduce((a, b) => a + b, 0) / dia.length;
        if (avgSys >= 140 || avgDia >= 90)
            return 'HIGH_RISK';
        if (avgSys >= 130 || avgDia >= 85)
            return 'ELEVATED';
        return 'NORMAL';
    }
    glucoseSpike(values) {
        const latest = values[values.length - 1];
        const prev = values.slice(0, values.length - 1);
        const avgPrev = prev.reduce((a, b) => a + b, 0) / prev.length;
        if (latest > avgPrev * 1.4)
            return true;
        return false;
    }
};
exports.MeasurementRiskService = MeasurementRiskService;
exports.MeasurementRiskService = MeasurementRiskService = __decorate([
    (0, common_1.Injectable)()
], MeasurementRiskService);
