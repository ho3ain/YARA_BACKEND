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
exports.ActivityAggregationService = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const luxon_1 = require("luxon");
const typeorm_2 = require("typeorm");
const activity_daily_stats_entity_1 = require("../../../entities/activity/activity-daily-stats.entity");
const activity_log_entity_1 = require("../../../entities/activity/activity-log.entity");
const activity_plan_entity_1 = require("../../../entities/activity/activity-plan.entity");
const activity_reminder_link_entity_1 = require("../../../entities/activity/activity-reminder-link.entity");
const reminder_occurrence_entity_1 = require("../../../entities/reminder/reminder-occurrence.entity");
const activity_log_status_enum_1 = require("../enums/activity-log-status.enum");
let ActivityAggregationService = class ActivityAggregationService {
    constructor(statsRepo, planRepo, logRepo, linkRepo, occurrenceRepo) {
        this.statsRepo = statsRepo;
        this.planRepo = planRepo;
        this.logRepo = logRepo;
        this.linkRepo = linkRepo;
        this.occurrenceRepo = occurrenceRepo;
    }
    async aggregate(planInput, patientInput, explicitDate) {
        let plan;
        let patient;
        let date;
        if (typeof planInput === 'string') {
            const loaded = await this.planRepo.findOne({
                where: { id: planInput },
                relations: ['patient'],
            });
            if (!loaded?.patient)
                return null;
            plan = loaded;
            patient = loaded.patient;
            date = patientInput;
        }
        else {
            plan = planInput;
            patient = patientInput;
            date = explicitDate;
        }
        const day = luxon_1.DateTime.fromISO(date, { zone: patient.timezone });
        const from = day.startOf('day').toUTC().toJSDate();
        const to = day.endOf('day').toUTC().toJSDate();
        const logs = await this.logRepo.find({
            where: {
                activity_plan_id: plan.id,
                patient_id: patient.patient_id,
                logged_at: (0, typeorm_2.Between)(from, to),
            },
        });
        const link = await this.linkRepo.findOne({
            where: { activity_plan_id: plan.id },
        });
        const expectedCount = link
            ? await this.occurrenceRepo.count({
                where: { reminder_id: link.reminder_id, due_at: (0, typeorm_2.Between)(from, to) },
            })
            : 0;
        const done = logs.filter((log) => log.status === activity_log_status_enum_1.ActivityLogStatus.DONE);
        const skipped = logs.filter((log) => log.status === activity_log_status_enum_1.ActivityLogStatus.SKIPPED).length;
        const missed = logs.filter((log) => log.status === activity_log_status_enum_1.ActivityLogStatus.MISSED).length;
        const total = done.reduce((sum, log) => sum + Number(log.value ?? 0), 0);
        let stats = await this.statsRepo.findOne({
            where: {
                patient_id: patient.patient_id,
                activity_plan_id: plan.id,
                date,
            },
        });
        if (!stats)
            stats = this.statsRepo.create({
                patient_id: patient.patient_id,
                activity_plan_id: plan.id,
                date,
            });
        Object.assign(stats, {
            timezone: patient.timezone,
            total_value: total,
            completion_count: done.length,
            skipped_count: skipped,
            missed_count: missed,
            expected_count: expectedCount,
            completed: done.length > 0,
        });
        return this.statsRepo.save(stats);
    }
    async rebuild(plan, patient, fromDate, toDate) {
        const results = [];
        let day = luxon_1.DateTime.fromISO(fromDate, { zone: patient.timezone }).startOf('day');
        const end = luxon_1.DateTime.fromISO(toDate, { zone: patient.timezone }).startOf('day');
        while (day <= end) {
            const date = day.toISODate();
            if (date) {
                const stats = await this.aggregate(plan, patient, date);
                if (stats)
                    results.push(stats);
            }
            day = day.plus({ days: 1 });
        }
        return results;
    }
};
exports.ActivityAggregationService = ActivityAggregationService;
exports.ActivityAggregationService = ActivityAggregationService = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, typeorm_1.InjectRepository)(activity_daily_stats_entity_1.ActivityDailyStats)),
    __param(1, (0, typeorm_1.InjectRepository)(activity_plan_entity_1.ActivityPlan)),
    __param(2, (0, typeorm_1.InjectRepository)(activity_log_entity_1.ActivityLog)),
    __param(3, (0, typeorm_1.InjectRepository)(activity_reminder_link_entity_1.ActivityReminderLink)),
    __param(4, (0, typeorm_1.InjectRepository)(reminder_occurrence_entity_1.ReminderOccurrence)),
    __metadata("design:paramtypes", [typeorm_2.Repository,
        typeorm_2.Repository,
        typeorm_2.Repository,
        typeorm_2.Repository,
        typeorm_2.Repository])
], ActivityAggregationService);
