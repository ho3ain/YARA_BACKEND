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
var ReminderSchedulerService_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.ReminderSchedulerService = void 0;
const common_1 = require("@nestjs/common");
const schedule_1 = require("@nestjs/schedule");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const reminder_entity_1 = require("../../../entities/reminder/reminder.entity");
const reminder_status_enum_1 = require("../enums/reminder-status.enum");
const reminderCore_service_1 = require("./reminderCore.service");
const reminderOccurrence_service_1 = require("./reminderOccurrence.service");
let ReminderSchedulerService = ReminderSchedulerService_1 = class ReminderSchedulerService {
    constructor(reminderRepo, reminderCore, occurrences) {
        this.reminderRepo = reminderRepo;
        this.reminderCore = reminderCore;
        this.occurrences = occurrences;
        this.logger = new common_1.Logger(ReminderSchedulerService_1.name);
    }
    async processDueReminders() {
        const now = new Date();
        const reminders = await this.reminderRepo.find({
            where: { status: reminder_status_enum_1.ReminderStatus.ACTIVE },
        });
        for (const reminder of reminders) {
            const from = reminder.next_trigger_at ?? reminder.created_at ?? now;
            await this.occurrences.generateRange(reminder, from < now ? from : now, new Date(now.getTime() + 24 * 60 * 60 * 1000));
        }
        const claimed = await this.occurrences.claimDue(50);
        let succeeded = 0;
        let failed = 0;
        for (const occurrence of claimed) {
            try {
                await this.reminderCore.triggerOccurrence(occurrence);
                succeeded++;
            }
            catch (error) {
                failed++;
                this.logger.error(`Reminder occurrence ${occurrence.occurrence_id} dispatch failed`, error instanceof Error ? error.stack : String(error));
            }
        }
        return { claimed: claimed.length, succeeded, failed };
    }
};
exports.ReminderSchedulerService = ReminderSchedulerService;
__decorate([
    (0, schedule_1.Cron)(schedule_1.CronExpression.EVERY_MINUTE),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", Promise)
], ReminderSchedulerService.prototype, "processDueReminders", null);
exports.ReminderSchedulerService = ReminderSchedulerService = ReminderSchedulerService_1 = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, typeorm_1.InjectRepository)(reminder_entity_1.Reminder)),
    __metadata("design:paramtypes", [typeorm_2.Repository,
        reminderCore_service_1.ReminderCoreService,
        reminderOccurrence_service_1.ReminderOccurrenceService])
], ReminderSchedulerService);
