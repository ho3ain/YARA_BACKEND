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
exports.NotificationOrchestratorService = void 0;
const common_1 = require("@nestjs/common");
const notificationCreator_service_1 = require("./notificationCreator.service");
const notification_entity_1 = require("src/entities/notification/notification.entity");
const notification_workflow_enum_1 = require("../enums/notification-workflow.enum");
const notification_channel_enum_1 = require("../enums/notification-channel.enum");
let NotificationOrchestratorService = class NotificationOrchestratorService {
    constructor(creator) {
        this.creator = creator;
    }
    async executeWorkflow(workflow, payload) {
        switch (workflow) {
            case notification_workflow_enum_1.NotificationWorkflowType.SIMPLE_REMINDER:
                return this.handleSimpleReminder(payload);
            case notification_workflow_enum_1.NotificationWorkflowType.MEDICATION_ADHERENCE:
                return this.handleMedicationAdherence(payload);
            case notification_workflow_enum_1.NotificationWorkflowType.ESCALATION_FLOW:
                return this.handleEscalation(payload);
            default:
                throw new Error('Unsupported workflow');
        }
    }
    async handleSimpleReminder(payload) {
        return this.creator.create({
            ...payload,
            priority: notification_entity_1.NotificationPriority.MEDIUM,
            type: notification_entity_1.NotificationType.REMINDER,
        });
    }
    /**
     * Multi‑step reminder
     */
    async handleMedicationAdherence(payload) {
        await this.creator.create({
            ...payload,
            channels: [notification_channel_enum_1.NotificationChannel.PUSH],
            priority: notification_entity_1.NotificationPriority.HIGH,
            type: notification_entity_1.NotificationType.REMINDER,
        });
        await this.creator.create({
            ...payload,
            channels: [notification_channel_enum_1.NotificationChannel.SMS],
            priority: notification_entity_1.NotificationPriority.HIGH,
            type: notification_entity_1.NotificationType.REMINDER,
        });
    }
    /**
     * Escalation flow
     */
    async handleEscalation(payload) {
        const { caregiver_id } = payload;
        if (!caregiver_id)
            return;
        await this.creator.create({
            user_id: caregiver_id,
            custom_subject: 'Medication Missed',
            custom_body: 'Patient missed medication dose.',
            channels: [notification_channel_enum_1.NotificationChannel.PUSH, notification_channel_enum_1.NotificationChannel.SMS],
            priority: notification_entity_1.NotificationPriority.URGENT,
            type: notification_entity_1.NotificationType.ESCALATION,
        });
    }
};
exports.NotificationOrchestratorService = NotificationOrchestratorService;
exports.NotificationOrchestratorService = NotificationOrchestratorService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [notificationCreator_service_1.NotificationCreatorService])
], NotificationOrchestratorService);
