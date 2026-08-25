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
exports.AdaptiveReminderService = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const reminder_interaction_entity_1 = require("../../../entities/activity/reminder-interaction.entity");
const activity_reminder_link_entity_1 = require("../../../entities/activity/activity-reminder-link.entity");
const reminderCore_service_1 = require("../../reminder-core/services/reminderCore.service");
let AdaptiveReminderService = class AdaptiveReminderService {
    constructor(interactionRepo, linkRepo, reminderCore) {
        this.interactionRepo = interactionRepo;
        this.linkRepo = linkRepo;
        this.reminderCore = reminderCore;
    }
    async analyzeBehavior(planId) {
        const history = await this.interactionRepo.find({
            where: { activity_plan_id: planId },
            order: { scheduled_at: 'DESC' },
            take: 20,
        });
        if (history.length < 5)
            return;
        const delays = history
            .filter((h) => h.responded_at)
            .map((h) => (h.responded_at.getTime() - h.scheduled_at.getTime()) / 60000);
        if (!delays.length)
            return;
        const avgDelay = delays.reduce((a, b) => a + b, 0) / delays.length;
        if (avgDelay > 45) {
            await this.adjustReminder(planId, 20);
        }
        if (avgDelay < 5) {
            await this.adjustReminder(planId, -20);
        }
    }
    async adjustReminder(planId, minuteShift) {
        const reminder = await this.reminderCore.findActiveReminder('activity_plan', planId);
        if (!reminder)
            return;
        const config = {
            ...reminder.schedule_config,
        };
        const currentTime = typeof config.time === 'string' ? config.time : undefined;
        if (!currentTime)
            return;
        const date = new Date(`1970-01-01T${currentTime}`);
        date.setMinutes(date.getMinutes() + minuteShift);
        const newTime = date.toTimeString().slice(0, 5);
        const newConfig = {
            ...config,
            time: newTime,
        };
        await this.reminderCore.cancelReminderByEntity('activity_plan', planId);
        const dto = {
            entity_type: 'activity_plan',
            entity_id: planId,
            patient_id: reminder.patient_id ?? undefined,
            created_by_user_id: reminder.created_by_user_id ?? undefined,
            user_id: reminder.user_id ?? undefined,
            schedule_config: newConfig,
            timezone: reminder.timezone,
        };
        await this.reminderCore.createReminder(dto);
    }
};
exports.AdaptiveReminderService = AdaptiveReminderService;
exports.AdaptiveReminderService = AdaptiveReminderService = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, typeorm_1.InjectRepository)(reminder_interaction_entity_1.ReminderInteraction)),
    __param(1, (0, typeorm_1.InjectRepository)(activity_reminder_link_entity_1.ActivityReminderLink)),
    __metadata("design:paramtypes", [typeorm_2.Repository,
        typeorm_2.Repository,
        reminderCore_service_1.ReminderCoreService])
], AdaptiveReminderService);
