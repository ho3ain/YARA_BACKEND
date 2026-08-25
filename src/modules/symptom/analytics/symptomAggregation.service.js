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
exports.SymptomAggregationService = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const symptomLog_entity_1 = require("../../../entities/symptom/symptomLog.entity");
const symptomLogItem_entity_1 = require("../../../entities/symptom/symptomLogItem.entity");
let SymptomAggregationService = class SymptomAggregationService {
    constructor(logRepo, logItemRepo) {
        this.logRepo = logRepo;
        this.logItemRepo = logItemRepo;
    }
    async getSymptomAverage(profileId, symptomId, start, end) {
        const items = await this.logItemRepo
            .createQueryBuilder('item')
            .leftJoin('item.log', 'log')
            .where('log.profile_id = :profileId', { profileId })
            .andWhere('item.symptom_id = :symptomId', { symptomId })
            .andWhere('log.logged_at BETWEEN :start AND :end', {
            start,
            end,
        })
            .getMany();
        if (!items.length)
            return 0;
        const sum = items.reduce((acc, i) => acc + i.severity, 0);
        return sum / items.length;
    }
    async getWeeklyAggregation(profileId) {
        const end = new Date();
        const start = new Date();
        start.setDate(end.getDate() - 7);
        return this.logRepo.find({
            where: {
                profile_id: profileId,
                logged_at: (0, typeorm_2.Between)(start, end),
            },
            relations: ['items'],
        });
    }
};
exports.SymptomAggregationService = SymptomAggregationService;
exports.SymptomAggregationService = SymptomAggregationService = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, typeorm_1.InjectRepository)(symptomLog_entity_1.SymptomLog)),
    __param(1, (0, typeorm_1.InjectRepository)(symptomLogItem_entity_1.SymptomLogItem)),
    __metadata("design:paramtypes", [typeorm_2.Repository,
        typeorm_2.Repository])
], SymptomAggregationService);
