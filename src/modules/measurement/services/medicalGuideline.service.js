"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.MedicalGuidelineService = void 0;
const common_1 = require("@nestjs/common");
let MedicalGuidelineService = class MedicalGuidelineService {
    bloodPressure(sys, dia) {
        if (sys >= 180 || dia >= 120)
            return {
                level: 'CRITICAL',
                guideline: 'Immediate medical attention required',
            };
        if (sys >= 140 || dia >= 90)
            return {
                level: 'HIGH',
                guideline: 'Consult physician and monitor daily',
            };
        if (sys >= 130 || dia >= 85)
            return {
                level: 'ELEVATED',
                guideline: 'Lifestyle modification recommended',
            };
        return { level: 'NORMAL', guideline: 'Maintain healthy lifestyle' };
    }
    glucose(value) {
        if (value >= 250)
            return { level: 'CRITICAL', guideline: 'Risk of hyperglycemia crisis' };
        if (value >= 180)
            return { level: 'HIGH', guideline: 'Check insulin or diet plan' };
        if (value < 70)
            return { level: 'LOW', guideline: 'Possible hypoglycemia' };
        return { level: 'NORMAL', guideline: 'Within acceptable range' };
    }
};
exports.MedicalGuidelineService = MedicalGuidelineService;
exports.MedicalGuidelineService = MedicalGuidelineService = __decorate([
    (0, common_1.Injectable)()
], MedicalGuidelineService);
