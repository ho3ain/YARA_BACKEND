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
exports.SymptomLogService = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const symptomLog_entity_1 = require("../../../entities/symptom/symptomLog.entity");
const symptomLogItem_entity_1 = require("../../../entities/symptom/symptomLogItem.entity");
const symptomPlan_entity_1 = require("../../../entities/symptom/symptomPlan.entity");
const symptomSubject_service_1 = require("./symptomSubject.service");
const SEVERITY_MIN = 0;
const SEVERITY_MAX = 10;
const MOOD_MIN = 0;
const MOOD_MAX = 10;
let SymptomLogService = class SymptomLogService {
    constructor(planRepo, logRepo, dataSource, subjectService) {
        this.planRepo = planRepo;
        this.logRepo = logRepo;
        this.dataSource = dataSource;
        this.subjectService = subjectService;
    }
    /**
     * Creates a SymptomLog with canonical Patient/Actor ownership and
     * timezone-aware one-log-per-day enforcement at both application and DB
     * layers.
     */
    async createLog(actor, patient, dto) {
        this.subjectService.validateLegacyProfile(patient.patient_id, dto.profile_id);
        const plan = await this.planRepo.findOne({
            where: { plan_id: dto.plan_id, active: true },
        });
        if (!plan) {
            throw new common_1.NotFoundException('Active symptom plan not found');
        }
        if (plan.patient_id !== patient.patient_id) {
            throw new common_1.BadRequestException('Plan does not belong to the requested patient');
        }
        if (!dto.items || dto.items.length === 0) {
            throw new common_1.BadRequestException('At least one symptom item is required');
        }
        for (const item of dto.items) {
            if (item.severity < SEVERITY_MIN ||
                item.severity > SEVERITY_MAX ||
                !Number.isInteger(item.severity)) {
                throw new common_1.BadRequestException(`Severity must be an integer in [${SEVERITY_MIN}, ${SEVERITY_MAX}]`);
            }
        }
        if (dto.mood_score !== undefined &&
            dto.mood_score !== null &&
            (dto.mood_score < MOOD_MIN ||
                dto.mood_score > MOOD_MAX ||
                !Number.isInteger(dto.mood_score))) {
            throw new common_1.BadRequestException(`Mood score must be an integer in [${MOOD_MIN}, ${MOOD_MAX}]`);
        }
        const now = new Date();
        const timezone = patient.timezone ?? 'UTC';
        const logDay = this.computeLocalDay(now, timezone);
        const queryRunner = this.dataSource.createQueryRunner();
        await queryRunner.connect();
        await queryRunner.startTransaction();
        try {
            const existingToday = await queryRunner.manager.findOne(symptomLog_entity_1.SymptomLog, {
                where: {
                    patient_id: patient.patient_id,
                    plan_id: dto.plan_id,
                    log_day: logDay,
                },
            });
            if (existingToday) {
                throw new common_1.ConflictException('A symptom log already exists for this plan on the current patient day');
            }
            const savedLog = await queryRunner.manager.save(queryRunner.manager.create(symptomLog_entity_1.SymptomLog, {
                plan_id: dto.plan_id,
                patient_id: patient.patient_id,
                recorded_by_user_id: actor.user_id,
                user_id: actor.user_id,
                profile_id: dto.profile_id ?? patient.patient_id,
                logged_at: now,
                log_day: logDay,
                timezone,
                mood_score: dto.mood_score ?? null,
                note: dto.note ?? null,
            }));
            const itemsToCreate = dto.items.map((i) => queryRunner.manager.create(symptomLogItem_entity_1.SymptomLogItem, {
                log_id: savedLog.log_id,
                symptom_id: i.symptom_id,
                severity: i.severity,
            }));
            await queryRunner.manager.save(symptomLogItem_entity_1.SymptomLogItem, itemsToCreate);
            await queryRunner.commitTransaction();
            const fullLog = await this.logRepo.findOne({
                where: { log_id: savedLog.log_id },
                relations: ['items', 'items.symptom'],
            });
            if (!fullLog) {
                throw new common_1.InternalServerErrorException('Failed to load saved log');
            }
            return fullLog;
        }
        catch (err) {
            await queryRunner.rollbackTransaction();
            throw err;
        }
        finally {
            await queryRunner.release();
        }
    }
    async getRecentLogs(patientId, limit = 10) {
        return this.logRepo.find({
            where: { patient_id: patientId },
            relations: ['items', 'items.symptom'],
            order: { logged_at: 'DESC' },
            take: limit,
        });
    }
    async findById(id) {
        return this.logRepo.findOne({
            where: { log_id: id },
            relations: ['items', 'items.symptom'],
        });
    }
    /**
     * Compute YYYY-MM-DD for the given instant in the IANA timezone.
     * Falls back to UTC when timezone is unknown.
     */
    computeLocalDay(instant, timezone) {
        try {
            const formatter = new Intl.DateTimeFormat('en-CA', {
                timeZone: timezone,
                year: 'numeric',
                month: '2-digit',
                day: '2-digit',
            });
            return formatter.format(instant); // en-CA → YYYY-MM-DD
        }
        catch {
            const formatter = new Intl.DateTimeFormat('en-CA', {
                timeZone: 'UTC',
                year: 'numeric',
                month: '2-digit',
                day: '2-digit',
            });
            return formatter.format(instant);
        }
    }
};
exports.SymptomLogService = SymptomLogService;
exports.SymptomLogService = SymptomLogService = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, typeorm_1.InjectRepository)(symptomPlan_entity_1.SymptomPlan)),
    __param(1, (0, typeorm_1.InjectRepository)(symptomLog_entity_1.SymptomLog)),
    __metadata("design:paramtypes", [typeorm_2.Repository,
        typeorm_2.Repository,
        typeorm_2.DataSource,
        symptomSubject_service_1.SymptomSubjectService])
], SymptomLogService);
