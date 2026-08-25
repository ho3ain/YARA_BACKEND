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
exports.SymptomPlanService = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const symptomPlan_entity_1 = require("../../../entities/symptom/symptomPlan.entity");
const symptomPlanItem_entity_1 = require("../../../entities/symptom/symptomPlanItem.entity");
const symptom_reminder_link_entity_1 = require("../../../entities/symptom/symptom-reminder-link.entity");
const symptomSubject_service_1 = require("./symptomSubject.service");
const reminderCore_service_1 = require("../../reminder-core/services/reminderCore.service");
let SymptomPlanService = class SymptomPlanService {
    constructor(planRepo, itemRepo, linkRepo, dataSource, subjectService, reminderCore) {
        this.planRepo = planRepo;
        this.itemRepo = itemRepo;
        this.linkRepo = linkRepo;
        this.dataSource = dataSource;
        this.subjectService = subjectService;
        this.reminderCore = reminderCore;
    }
    /**
     * Creates a Symptom Plan with canonical Patient/Actor ownership and
     * delegates scheduling to Reminder Core via SymptomReminderLink.
     */
    async createPlan(actor, patient, dto) {
        this.subjectService.validateLegacyProfile(patient.patient_id, dto.profile_id);
        if (!dto.symptoms || dto.symptoms.length === 0) {
            throw new common_1.BadRequestException('At least one symptom is required');
        }
        const queryRunner = this.dataSource.createQueryRunner();
        await queryRunner.connect();
        await queryRunner.startTransaction();
        let savedPlan = null;
        try {
            const plan = queryRunner.manager.create(symptomPlan_entity_1.SymptomPlan, {
                patient_id: patient.patient_id,
                created_by_user_id: actor.user_id,
                user_id: actor.user_id, // legacy compatibility, nullable
                profile_id: dto.profile_id ?? patient.patient_id,
                frequency_type: dto.frequency_type,
                frequency_config: dto.frequency_config ?? null,
                default_baseline: typeof dto.default_baseline === 'number'
                    ? dto.default_baseline
                    : null,
                timezone: patient.timezone ?? 'UTC',
                start_date: dto.start_date,
                active: true,
            });
            savedPlan = await queryRunner.manager.save(plan);
            const items = dto.symptoms.map((s) => queryRunner.manager.create(symptomPlanItem_entity_1.SymptomPlanItem, {
                plan_id: savedPlan.plan_id,
                symptom_id: s.symptom_id,
                baseline: s.baseline ?? null,
            }));
            await queryRunner.manager.save(symptomPlanItem_entity_1.SymptomPlanItem, items);
            await queryRunner.commitTransaction();
        }
        catch (err) {
            await queryRunner.rollbackTransaction();
            throw err;
        }
        finally {
            await queryRunner.release();
        }
        // Reminder Core integration (canonical, no parallel scheduler)
        await this.ensureReminder(actor, patient, savedPlan);
        return this.findOne(savedPlan.plan_id);
    }
    async updatePlan(actor, patient, planId, dto) {
        const plan = await this.getOwnedPlan(patient.patient_id, planId);
        if (dto.frequency_type) {
            plan.frequency_type = dto.frequency_type;
        }
        if (dto.frequency_config !== undefined) {
            plan.frequency_config = dto.frequency_config;
        }
        if (dto.default_baseline !== undefined) {
            plan.default_baseline = dto.default_baseline;
        }
        if (dto.active !== undefined) {
            plan.active = dto.active;
        }
        const saved = await this.planRepo.save(plan);
        const link = await this.linkRepo.findOne({
            where: { plan_id: planId },
        });
        if (link) {
            if (dto.active === false) {
                await this.reminderCore.pauseForActor(actor, link.reminder_id);
            }
            else if (dto.active === true) {
                await this.reminderCore.resumeForActor(actor, link.reminder_id);
            }
            if (dto.frequency_type || dto.frequency_config) {
                await this.reminderCore.updateForActor(actor, link.reminder_id, {
                    schedule_config: this.toReminderSchedule(saved),
                });
            }
        }
        else if (saved.active) {
            await this.ensureReminder(actor, patient, saved);
        }
        return saved;
    }
    async findOne(planId) {
        const plan = await this.planRepo.findOne({
            where: { plan_id: planId },
            relations: ['items', 'items.symptom'],
        });
        if (!plan) {
            throw new common_1.NotFoundException('Symptom Plan not found');
        }
        return plan;
    }
    async findById(planId) {
        return this.planRepo.findOne({
            where: { plan_id: planId },
            relations: ['items', 'items.symptom'],
        });
    }
    async getOwnedPlan(patientId, planId) {
        const plan = await this.planRepo.findOne({
            where: { plan_id: planId, patient_id: patientId },
        });
        if (!plan)
            throw new common_1.NotFoundException('Symptom Plan not found');
        return plan;
    }
    async findByPatient(patientId) {
        return this.planRepo.find({
            where: { patient_id: patientId, active: true },
            relations: ['items', 'items.symptom'],
            order: { created_at: 'DESC' },
        });
    }
    async deactivate(actor, planId) {
        const plan = await this.planRepo.findOne({ where: { plan_id: planId } });
        if (!plan)
            throw new common_1.NotFoundException('Symptom Plan not found');
        const result = await this.planRepo.update(planId, { active: false });
        if (result.affected === 0) {
            throw new common_1.NotFoundException('Symptom Plan not found');
        }
        const link = await this.linkRepo.findOne({ where: { plan_id: planId } });
        if (link) {
            try {
                await this.reminderCore.cancelForActor(actor, link.reminder_id);
            }
            catch {
                // Reminder may already be cancelled; not a plan-level error.
            }
        }
    }
    async ensureReminder(actor, patient, plan) {
        if (plan.frequency_type === symptomPlan_entity_1.SymptomFrequencyType.AS_NEEDED)
            return null;
        const existing = await this.linkRepo.findOne({
            where: { plan_id: plan.plan_id },
        });
        if (existing)
            return existing;
        const reminder = await this.reminderCore.createForActor(actor, {
            patient_id: patient.patient_id,
            created_by_user_id: actor.user_id,
            entity_type: 'symptom_plan',
            entity_id: plan.plan_id,
            schedule_config: this.toReminderSchedule(plan),
            timezone: patient.timezone ?? 'UTC',
        });
        return this.linkRepo.save(this.linkRepo.create({
            plan_id: plan.plan_id,
            reminder_id: reminder.reminder_id,
        }));
    }
    toReminderSchedule(plan) {
        const config = (plan.frequency_config ?? {});
        const timesRaw = Array.isArray(config.reminder_times)
            ? config.reminder_times
            : [];
        const times = timesRaw.filter((value) => typeof value === 'string');
        switch (plan.frequency_type) {
            case symptomPlan_entity_1.SymptomFrequencyType.DAILY:
                return { type: 'daily', times };
            case symptomPlan_entity_1.SymptomFrequencyType.WEEKLY_DAYS: {
                const days = Array.isArray(config.days_of_week)
                    ? config.days_of_week.filter((v) => typeof v === 'number')
                    : [];
                return { type: 'specific_days', specific_days: days, times };
            }
            case symptomPlan_entity_1.SymptomFrequencyType.EVERY_X_DAYS: {
                const interval = Number(config.interval_days);
                return { type: 'interval', interval_count: interval, interval_unit: 'day' };
            }
            case symptomPlan_entity_1.SymptomFrequencyType.AS_NEEDED:
                return { type: 'as_needed' };
            default:
                throw new common_1.BadRequestException(`Unsupported symptom frequency_type: ${plan.frequency_type}`);
        }
    }
};
exports.SymptomPlanService = SymptomPlanService;
exports.SymptomPlanService = SymptomPlanService = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, typeorm_1.InjectRepository)(symptomPlan_entity_1.SymptomPlan)),
    __param(1, (0, typeorm_1.InjectRepository)(symptomPlanItem_entity_1.SymptomPlanItem)),
    __param(2, (0, typeorm_1.InjectRepository)(symptom_reminder_link_entity_1.SymptomReminderLink)),
    __metadata("design:paramtypes", [typeorm_2.Repository,
        typeorm_2.Repository,
        typeorm_2.Repository,
        typeorm_2.DataSource,
        symptomSubject_service_1.SymptomSubjectService,
        reminderCore_service_1.ReminderCoreService])
], SymptomPlanService);
