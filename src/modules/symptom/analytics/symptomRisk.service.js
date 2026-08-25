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
exports.SymptomRiskService = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const symptomLogItem_entity_1 = require("../../../entities/symptom/symptomLogItem.entity");
let SymptomRiskService = class SymptomRiskService {
    constructor(itemRepo) {
        this.itemRepo = itemRepo;
    }
    async detectHighSeverityRisk(profileId, symptomId) {
        const items = await this.itemRepo
            .createQueryBuilder('item')
            .leftJoin('item.log', 'log')
            .where('log.profile_id = :profileId', { profileId })
            .andWhere('item.symptom_id = :symptomId', { symptomId })
            .andWhere('item.severity >= :level', { level: 8 })
            .orderBy('log.logged_at', 'DESC')
            .limit(5)
            .getMany();
        return items.length >= 3;
    }
};
exports.SymptomRiskService = SymptomRiskService;
exports.SymptomRiskService = SymptomRiskService = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, typeorm_1.InjectRepository)(symptomLogItem_entity_1.SymptomLogItem)),
    __metadata("design:paramtypes", [typeorm_2.Repository])
], SymptomRiskService);
