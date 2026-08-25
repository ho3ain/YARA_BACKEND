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
exports.ActivityLogService = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const luxon_1 = require("luxon");
const typeorm_2 = require("typeorm");
const activity_log_entity_1 = require("../../../entities/activity/activity-log.entity");
const activity_plan_entity_1 = require("../../../entities/activity/activity-plan.entity");
const reminder_interaction_entity_1 = require("../../../entities/activity/reminder-interaction.entity");
const activity_log_status_enum_1 = require("../enums/activity-log-status.enum");
const activityAggregation_service_1 = require("../analytics/activityAggregation.service");
const activitySubject_service_1 = require("./activitySubject.service");
let ActivityLogService = class ActivityLogService {
    constructor(logRepo, planRepo, dataSource, aggregation, subjectService) {
        this.logRepo = logRepo;
        this.planRepo = planRepo;
        this.dataSource = dataSource;
        this.aggregation = aggregation;
        this.subjectService = subjectService;
    }
    async logActivity(actor, patient, dto) {
        this.subjectService.validateLegacyProfile(patient.patient_id, dto.profile_id);
        const plan = await this.planRepo.findOne({
            where: { id: dto.activity_plan_id },
        });
        if (!plan)
            throw new common_1.NotFoundException('Activity plan not found');
        if (plan.patient_id !== patient.patient_id)
            throw new common_1.BadRequestException('Activity plan does not match Patient');
        if (!plan.active)
            throw new common_1.BadRequestException('Activity plan is inactive');
        const saved = await this.dataSource.transaction(async (manager) => {
            const log = await manager.save(manager.create(activity_log_entity_1.ActivityLog, {
                activity_plan_id: plan.id,
                patient_id: patient.patient_id,
                recorded_by_user_id: actor.user_id,
                profile_id: dto.profile_id ?? null,
                template_id: plan.template_id,
                value: dto.value ?? null,
                unit: dto.unit ?? null,
                status: dto.status ?? activity_log_status_enum_1.ActivityLogStatus.DONE,
                logged_at: new Date(),
            }));
            const interaction = await manager.findOne(reminder_interaction_entity_1.ReminderInteraction, {
                where: {
                    activity_plan_id: plan.id,
                    patient_id: patient.patient_id,
                    completed: false,
                },
                order: { scheduled_at: 'DESC' },
            });
            if (interaction) {
                interaction.completed = true;
                interaction.responded_at = new Date();
                await manager.save(interaction);
            }
            return log;
        });
        const date = luxon_1.DateTime.fromJSDate(saved.logged_at)
            .setZone(patient.timezone)
            .toISODate();
        if (date)
            await this.aggregation.aggregate(plan, patient, date);
        return saved;
    }
};
exports.ActivityLogService = ActivityLogService;
exports.ActivityLogService = ActivityLogService = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, typeorm_1.InjectRepository)(activity_log_entity_1.ActivityLog)),
    __param(1, (0, typeorm_1.InjectRepository)(activity_plan_entity_1.ActivityPlan)),
    __metadata("design:paramtypes", [typeorm_2.Repository,
        typeorm_2.Repository,
        typeorm_2.DataSource,
        activityAggregation_service_1.ActivityAggregationService,
        activitySubject_service_1.ActivitySubjectService])
], ActivityLogService);
