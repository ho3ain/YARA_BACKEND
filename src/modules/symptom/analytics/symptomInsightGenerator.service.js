"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.SymptomInsightGeneratorService = void 0;
const common_1 = require("@nestjs/common");
let SymptomInsightGeneratorService = class SymptomInsightGeneratorService {
    generate(symptomA, symptomB, correlation) {
        if (correlation > 0.7) {
            return `${symptomA} appears strongly related to ${symptomB}.`;
        }
        if (correlation > 0.4) {
            return `${symptomA} may be moderately related to ${symptomB}.`;
        }
        return `No strong relationship detected between ${symptomA} and ${symptomB}.`;
    }
};
exports.SymptomInsightGeneratorService = SymptomInsightGeneratorService;
exports.SymptomInsightGeneratorService = SymptomInsightGeneratorService = __decorate([
    (0, common_1.Injectable)()
], SymptomInsightGeneratorService);
