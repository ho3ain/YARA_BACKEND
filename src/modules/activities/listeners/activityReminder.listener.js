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
Object.defineProperty(exports, "__esModule", { value: true });
exports.ActivityReminderListener = void 0;
const common_1 = require("@nestjs/common");
const event_emitter_1 = require("@nestjs/event-emitter");
const reminderInteraction_service_1 = require("../services/reminderInteraction.service");
let ActivityReminderListener = class ActivityReminderListener {
    constructor(interactionService) {
        this.interactionService = interactionService;
    }
    async handleReminderExecuted(payload) {
        if (!payload.entity_id)
            return;
        await this.interactionService.recordExecution({
            reminder_id: payload.reminder_id,
            activity_plan_id: payload.entity_id,
            profile_id: payload.profile_id,
            scheduled_at: payload.scheduled_at,
        });
    }
};
exports.ActivityReminderListener = ActivityReminderListener;
__decorate([
    (0, event_emitter_1.OnEvent)('reminder.executed'),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", Promise)
], ActivityReminderListener.prototype, "handleReminderExecuted", null);
exports.ActivityReminderListener = ActivityReminderListener = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [reminderInteraction_service_1.ReminderInteractionService])
], ActivityReminderListener);
