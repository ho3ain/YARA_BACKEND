"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.MeasurementMedicalRuleService = void 0;
const common_1 = require("@nestjs/common");
let MeasurementMedicalRuleService = class MeasurementMedicalRuleService {
    checkBloodPressure(sys, dia) {
        if (sys >= 180 || dia >= 120)
            return 'CRITICAL';
        if (sys >= 140 || dia >= 90)
            return 'HIGH';
        if (sys < 90 || dia < 60)
            return 'LOW';
        return 'NORMAL';
    }
    checkGlucose(value) {
        if (value >= 250)
            return 'CRITICAL';
        if (value >= 180)
            return 'HIGH';
        if (value < 70)
            return 'LOW';
        return 'NORMAL';
    }
};
exports.MeasurementMedicalRuleService = MeasurementMedicalRuleService;
exports.MeasurementMedicalRuleService = MeasurementMedicalRuleService = __decorate([
    (0, common_1.Injectable)()
], MeasurementMedicalRuleService);
