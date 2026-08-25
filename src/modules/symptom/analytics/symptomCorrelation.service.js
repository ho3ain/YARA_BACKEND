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
var __param = (this && this.__param) || function (paramIndex, decorator) {
    return function (target, key) { decorator(target, key, paramIndex); }
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.SymptomCorrelationService = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const symptomLog_entity_1 = require("../../../entities/symptom/symptomLog.entity");
const symptomLogItem_entity_1 = require("../../../entities/symptom/symptomLogItem.entity");
let SymptomCorrelationService = class SymptomCorrelationService {
    constructor(logRepo, itemRepo) {
        this.logRepo = logRepo;
        this.itemRepo = itemRepo;
    }
    async correlateSymptoms(profileId, symptomA, symptomB, days = 14) {
        const end = new Date();
        const start = new Date();
        start.setDate(end.getDate() - days);
        const logs = await this.logRepo.find({
            where: {
                profile_id: profileId,
                logged_at: (0, typeorm_2.Between)(start, end),
            },
            relations: ['items'],
            order: { logged_at: 'ASC' },
        });
        const valuesA = [];
        const valuesB = [];
        logs.forEach((log) => {
            const a = log.items.find((i) => i.symptom_id === symptomA);
            const b = log.items.find((i) => i.symptom_id === symptomB);
            if (a && b) {
                valuesA.push(a.severity);
                valuesB.push(b.severity);
            }
        });
        if (valuesA.length < 5) {
            return {
                correlated: false,
                correlation: 0,
                strength: 'INSUFFICIENT_DATA',
                sampleSize: valuesA.length,
            };
        }
        const correlation = this.calculatePearson(valuesA, valuesB);
        return {
            correlated: Math.abs(correlation) > 0.4,
            correlation,
            strength: this.getCorrelationStrength(correlation),
            sampleSize: valuesA.length,
        };
    }
    calculatePearson(x, y) {
        const n = x.length;
        const avgX = x.reduce((a, b) => a + b) / n;
        const avgY = y.reduce((a, b) => a + b) / n;
        let numerator = 0;
        let denomX = 0;
        let denomY = 0;
        for (let i = 0; i < n; i++) {
            numerator += (x[i] - avgX) * (y[i] - avgY);
            denomX += Math.pow(x[i] - avgX, 2);
            denomY += Math.pow(y[i] - avgY, 2);
        }
        return numerator / Math.sqrt(denomX * denomY);
    }
    getCorrelationStrength(value) {
        const abs = Math.abs(value);
        if (abs > 0.8)
            return 'VERY_STRONG';
        if (abs > 0.6)
            return 'STRONG';
        if (abs > 0.4)
            return 'MODERATE';
        if (abs > 0.2)
            return 'WEAK';
        return 'NONE';
    }
};
exports.SymptomCorrelationService = SymptomCorrelationService;
exports.SymptomCorrelationService = SymptomCorrelationService = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, typeorm_1.InjectRepository)(symptomLog_entity_1.SymptomLog)),
    __param(1, (0, typeorm_1.InjectRepository)(symptomLogItem_entity_1.SymptomLogItem)),
    __metadata("design:paramtypes", [typeorm_2.Repository,
        typeorm_2.Repository])
], SymptomCorrelationService);
