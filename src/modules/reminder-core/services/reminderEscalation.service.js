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
var ReminderEscalationService_1;
var _a;
Object.defineProperty(exports, "__esModule", { value: true });
exports.ReminderEscalationService = void 0;
const common_1 = require("@nestjs/common");
const notificationCreator_service_1 = require("src/modules/notification/services/notificationCreator.service");
const notification_channel_enum_1 = require("src/modules/notification/enums/notification-channel.enum");
let ReminderEscalationService = ReminderEscalationService_1 = class ReminderEscalationService {
    constructor(notificationCreator) {
        this.notificationCreator = notificationCreator;
        this.logger = new common_1.Logger(ReminderEscalationService_1.name);
    }
    async escalate(userId, medicationPlanId, minutesLate) {
        this.logger.warn(`Escalation triggered for user ${userId}, late: ${minutesLate} minutes`);
        if (minutesLate >= 60) {
            await this.notificationCreator.create({
                user_id: userId,
                custom_subject: 'Urgent Medication Alert',
                custom_body: 'You missed your medication dose.',
                channels: [notification_channel_enum_1.NotificationChannel.SMS],
                medication_plan_id: medicationPlanId,
            });
        }
    }
};
exports.ReminderEscalationService = ReminderEscalationService;
exports.ReminderEscalationService = ReminderEscalationService = ReminderEscalationService_1 = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [typeof (_a = typeof notificationCreator_service_1.NotificationCreatorService !== "undefined" && notificationCreator_service_1.NotificationCreatorService) === "function" ? _a : Object])
], ReminderEscalationService);
