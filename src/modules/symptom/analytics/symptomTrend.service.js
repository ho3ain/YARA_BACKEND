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
Object.defineProperty(exports, "__esModule", { value: true });
exports.SymptomTrendService = void 0;
const common_1 = require("@nestjs/common");
const symptomAggregation_service_1 = require("./symptomAggregation.service");
let SymptomTrendService = class SymptomTrendService {
    constructor(aggregationService) {
        this.aggregationService = aggregationService;
    }
    async getTrend(profileId, symptomId) {
        const now = new Date();
        const mid = new Date();
        mid.setDate(now.getDate() - 7);
        const start = new Date();
        start.setDate(now.getDate() - 14);
        const firstWeek = await this.aggregationService.getSymptomAverage(profileId, symptomId, start, mid);
        const secondWeek = await this.aggregationService.getSymptomAverage(profileId, symptomId, mid, now);
        const diff = secondWeek - firstWeek;
        if (diff > 1)
            return 'UP';
        if (diff < -1)
            return 'DOWN';
        return 'STABLE';
    }
};
exports.SymptomTrendService = SymptomTrendService;
exports.SymptomTrendService = SymptomTrendService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [symptomAggregation_service_1.SymptomAggregationService])
], SymptomTrendService);
