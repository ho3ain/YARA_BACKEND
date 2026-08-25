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
exports.MeasurementTrendService = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const measurement_record_entity_1 = require("../../../entities/measurement/measurement-record.entity");
const measurement_record_component_entity_1 = require("../../../entities/measurement/measurement-record-component.entity");
let MeasurementTrendService = class MeasurementTrendService {
    constructor(componentRepo) {
        this.componentRepo = componentRepo;
    }
    async lastValues(recipientId, componentKey, limit = 30) {
        return this.componentRepo
            .createQueryBuilder('c')
            .innerJoin(measurement_record_entity_1.MeasurementRecord, 'r', 'r.id = c.measurement_record_id')
            .where('r.recipient_id = :recipientId', { recipientId })
            .andWhere('c.component_key = :componentKey', { componentKey })
            .orderBy('r.recorded_at', 'DESC')
            .limit(limit)
            .getMany();
    }
    async movingAverage(values, window = 5) {
        const result = [];
        for (let i = 0; i < values.length; i++) {
            const start = Math.max(0, i - window + 1);
            const slice = values.slice(start, i + 1);
            const avg = slice.reduce((a, b) => a + b, 0) / slice.length;
            result.push(avg);
        }
        return result;
    }
};
exports.MeasurementTrendService = MeasurementTrendService;
exports.MeasurementTrendService = MeasurementTrendService = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, typeorm_1.InjectRepository)(measurement_record_component_entity_1.MeasurementRecordComponent)),
    __metadata("design:paramtypes", [typeorm_2.Repository])
], MeasurementTrendService);
