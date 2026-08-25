"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.SymptomRuleEngineService = void 0;
const common_1 = require("@nestjs/common");
let SymptomRuleEngineService = class SymptomRuleEngineService {
    evaluateSeverityTrend(severities) {
        const highDays = severities.filter((s) => s >= 8).length;
        if (highDays >= 3) {
            return {
                risk: true,
                level: 'HIGH',
                message: 'Persistent high severity detected',
            };
        }
        return { risk: false };
    }
    evaluateMoodTrend(moods) {
        const lowMood = moods.filter((m) => m <= 2).length;
        if (lowMood >= 4) {
            return {
                risk: true,
                level: 'MEDIUM',
                message: 'Consistently low mood detected',
            };
        }
        return { risk: false };
    }
};
exports.SymptomRuleEngineService = SymptomRuleEngineService;
exports.SymptomRuleEngineService = SymptomRuleEngineService = __decorate([
    (0, common_1.Injectable)()
], SymptomRuleEngineService);
