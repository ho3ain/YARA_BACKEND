"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.SymptomRecommendationService = void 0;
const common_1 = require("@nestjs/common");
let SymptomRecommendationService = class SymptomRecommendationService {
    suggest(symptomName, severity) {
        if (severity >= 8) {
            return `Your ${symptomName} level is very high. Consider consulting a healthcare professional.`;
        }
        if (severity >= 5) {
            return `Your ${symptomName} is elevated. Monitor closely and ensure proper rest.`;
        }
        return `Your ${symptomName} is currently mild. Keep tracking.`;
    }
};
exports.SymptomRecommendationService = SymptomRecommendationService;
exports.SymptomRecommendationService = SymptomRecommendationService = __decorate([
    (0, common_1.Injectable)()
], SymptomRecommendationService);
