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
exports.MedicationAdherenceQueryService = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const medication_adherence_entity_1 = require("../../../entities/medication/medication-adherence.entity");
const adherence_status_enum_1 = require("../enums/adherence-status.enum");
let MedicationAdherenceQueryService = class MedicationAdherenceQueryService {
    constructor(adherenceRepo) {
        this.adherenceRepo = adherenceRepo;
    }
    async getPatientAdherence(patientMedicationId, query) {
        const page = Math.max(Number(query.page ?? 1), 1);
        const limit = Math.min(Math.max(Number(query.limit ?? 30), 1), 100);
        const where = {
            patient_medication_id: patientMedicationId,
        };
        if (query.status) {
            where.status = query.status;
        }
        if (query.from && query.to) {
            where.expected_at = (0, typeorm_2.Between)(new Date(query.from), new Date(query.to));
        }
        else if (query.from) {
            where.expected_at = (0, typeorm_2.MoreThanOrEqual)(new Date(query.from));
        }
        else if (query.to) {
            where.expected_at = (0, typeorm_2.LessThanOrEqual)(new Date(query.to));
        }
        const [items, total] = await this.adherenceRepo.findAndCount({
            where,
            order: {
                expected_at: 'DESC',
            },
            skip: (page - 1) * limit,
            take: limit,
        });
        return {
            items,
            meta: {
                page,
                limit,
                total,
                total_pages: Math.ceil(total / limit),
                has_next_page: page * limit < total,
                has_previous_page: page > 1,
            },
        };
    }
    async getLatestRecords(patientMedicationId, limit = 100) {
        return this.adherenceRepo.find({
            where: {
                patient_medication_id: patientMedicationId,
            },
            order: {
                expected_at: 'DESC',
            },
            take: Math.min(limit, 500),
        });
    }
    async getRecordsBetweenDates(patientMedicationId, from, to) {
        return this.adherenceRepo.find({
            where: {
                patient_medication_id: patientMedicationId,
                expected_at: (0, typeorm_2.Between)(from, to),
            },
            order: {
                expected_at: 'DESC',
            },
        });
    }
    async getStatusCounts(patientMedicationId, from, to) {
        const qb = this.adherenceRepo
            .createQueryBuilder('adherence')
            .select('adherence.status', 'status')
            .addSelect('COUNT(*)', 'count')
            .where('adherence.patient_medication_id = :patientMedicationId', {
            patientMedicationId,
        })
            .groupBy('adherence.status');
        if (from) {
            qb.andWhere('adherence.expected_at >= :from', { from });
        }
        if (to) {
            qb.andWhere('adherence.expected_at <= :to', { to });
        }
        const rows = await qb.getRawMany();
        let taken = 0;
        let missed = 0;
        let late = 0;
        let skipped = 0;
        let pending = 0;
        for (const row of rows) {
            const count = Number(row.count);
            if (row.status === adherence_status_enum_1.AdherenceStatus.TAKEN) {
                taken = count;
            }
            if (row.status === adherence_status_enum_1.AdherenceStatus.MISSED) {
                missed = count;
            }
            if (row.status === adherence_status_enum_1.AdherenceStatus.LATE) {
                late = count;
            }
            if (row.status === adherence_status_enum_1.AdherenceStatus.SKIPPED) {
                skipped = count;
            }
            if (row.status === adherence_status_enum_1.AdherenceStatus.PENDING) {
                pending = count;
            }
        }
        return {
            taken,
            missed,
            late,
            skipped,
            pending,
            total: taken + missed + late + skipped + pending,
        };
    }
};
exports.MedicationAdherenceQueryService = MedicationAdherenceQueryService;
exports.MedicationAdherenceQueryService = MedicationAdherenceQueryService = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, typeorm_1.InjectRepository)(medication_adherence_entity_1.MedicationAdherence)),
    __metadata("design:paramtypes", [typeorm_2.Repository])
], MedicationAdherenceQueryService);
