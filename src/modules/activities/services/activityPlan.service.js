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
exports.ActivityPlanService = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const activity_plan_entity_1 = require("../../../entities/activity/activity-plan.entity");
const activity_reminder_link_entity_1 = require("../../../entities/activity/activity-reminder-link.entity");
const activity_template_entity_1 = require("../../../entities/activity/activity-template.entity");
const reminderCore_service_1 = require("../../reminder-core/services/reminderCore.service");
const activity_frequency_type_enum_1 = require("../enums/activity-frequency-type.enum");
const activitySubject_service_1 = require("./activitySubject.service");
let ActivityPlanService = class ActivityPlanService {
    constructor(planRepo, linkRepo, templateRepo, reminderCore, subjectService) {
        this.planRepo = planRepo;
        this.linkRepo = linkRepo;
        this.templateRepo = templateRepo;
        this.reminderCore = reminderCore;
        this.subjectService = subjectService;
    }
    async createPlan(actor, patient, dto) {
        this.subjectService.validateLegacyProfile(patient.patient_id, dto.profile_id);
        if (dto.template_id &&
            !(await this.templateRepo.exist({ where: { id: dto.template_id } }))) {
            throw new common_1.NotFoundException('Activity template not found');
        }
        const plan = await this.planRepo.save(this.planRepo.create({
            patient_id: patient.patient_id,
            created_by_user_id: actor.user_id,
            user_id: actor.user_id,
            profile_id: dto.profile_id ?? null,
            template_id: dto.template_id ?? null,
            custom_name: dto.custom_name ?? null,
            frequency_type: dto.frequency_type,
            frequency_config: dto.frequency_config ?? null,
            active: true,
        }));
        await this.ensureReminder(actor, patient, plan);
        return plan;
    }
    async updatePlan(actor, patient, planId, dto) {
        const plan = await this.getOwnedPlan(patient.patient_id, planId);
        if (dto.frequency_type)
            plan.frequency_type = dto.frequency_type;
        if (dto.frequency_config)
            plan.frequency_config = dto.frequency_config;
        if (dto.active !== undefined)
            plan.active = dto.active;
        const saved = await this.planRepo.save(plan);
        const link = await this.linkRepo.findOne({
            where: { activity_plan_id: planId },
        });
        if (link) {
            if (dto.active === false)
                await this.reminderCore.pauseForActor(actor, link.reminder_id);
            else if (dto.active === true)
                await this.reminderCore.resumeForActor(actor, link.reminder_id);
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
    async getStats(patientId, id) {
        const plan = await this.getOwnedPlan(patientId, id);
        return { plan_id: id, active: plan.active, frequency: plan.frequency_type };
    }
    async getOwnedPlan(patientId, planId) {
        const plan = await this.planRepo.findOne({
            where: { id: planId, patient_id: patientId },
        });
        if (!plan)
            throw new common_1.NotFoundException('Activity plan not found');
        return plan;
    }
    async ensureReminder(actor, patient, plan) {
        if (plan.frequency_type === activity_frequency_type_enum_1.ActivityFrequencyType.AS_NEEDED)
            return null;
        const existing = await this.linkRepo.findOne({
            where: { activity_plan_id: plan.id },
        });
        if (existing)
            return existing;
        const reminder = await this.reminderCore.createForActor(actor, {
            patient_id: patient.patient_id,
            created_by_user_id: actor.user_id,
            entity_type: 'activity_plan',
            entity_id: plan.id,
            schedule_config: this.toReminderSchedule(plan),
            timezone: patient.timezone,
        });
        return this.linkRepo.save(this.linkRepo.create({
            activity_plan_id: plan.id,
            reminder_id: reminder.reminder_id,
        }));
    }
    toReminderSchedule(plan) {
        const config = plan.frequency_config ?? {};
        const times = Array.isArray(config.reminder_times)
            ? config.reminder_times.filter((value) => typeof value === 'string')
            : [];
        switch (plan.frequency_type) {
            case activity_frequency_type_enum_1.ActivityFrequencyType.DAILY:
                return { type: 'daily', times };
            case activity_frequency_type_enum_1.ActivityFrequencyType.WEEKLY_DAYS:
                return {
                    type: 'specific_days',
                    specific_days: config.days_of_week,
                    times,
                };
            case activity_frequency_type_enum_1.ActivityFrequencyType.EVERY_X_DAYS:
                return {
                    type: 'interval',
                    interval_count: config.interval_days,
                    interval_unit: 'day',
                };
            case activity_frequency_type_enum_1.ActivityFrequencyType.X_TIMES_PER_DAY:
                if (!times.length)
                    throw new common_1.BadRequestException('reminder_times required for x_times_per_day');
                return { type: 'multiple_times_daily', times };
            case activity_frequency_type_enum_1.ActivityFrequencyType.AS_NEEDED:
                return { type: 'as_needed' };
        }
    }
};
exports.ActivityPlanService = ActivityPlanService;
exports.ActivityPlanService = ActivityPlanService = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, typeorm_1.InjectRepository)(activity_plan_entity_1.ActivityPlan)),
    __param(1, (0, typeorm_1.InjectRepository)(activity_reminder_link_entity_1.ActivityReminderLink)),
    __param(2, (0, typeorm_1.InjectRepository)(activity_template_entity_1.ActivityTemplate)),
    __metadata("design:paramtypes", [typeorm_2.Repository,
        typeorm_2.Repository,
        typeorm_2.Repository,
        reminderCore_service_1.ReminderCoreService,
        activitySubject_service_1.ActivitySubjectService])
], ActivityPlanService);
