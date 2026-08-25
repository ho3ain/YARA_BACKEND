"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.ProfileCompletionService = void 0;
const common_1 = require("@nestjs/common");
const profile_completion_rules_1 = require("../profile-completion/profile-completion.rules");
let ProfileCompletionService = class ProfileCompletionService {
    calculate(patient) {
        let totalWeight = 0;
        let achievedWeight = 0;
        const missingFields = [];
        for (const rule of profile_completion_rules_1.PATIENT_COMPLETION_RULES) {
            totalWeight += rule.weight;
            const value = patient[rule.field];
            const isFilled = value !== null && value !== undefined && value !== '';
            if (isFilled) {
                achievedWeight += rule.weight;
            }
            else {
                missingFields.push(rule.label);
            }
        }
        const percentage = Math.round((achievedWeight / totalWeight) * 100);
        return {
            percentage,
            missingFields,
            isComplete: percentage === 100,
        };
    }
};
exports.ProfileCompletionService = ProfileCompletionService;
exports.ProfileCompletionService = ProfileCompletionService = __decorate([
    (0, common_1.Injectable)()
], ProfileCompletionService);
