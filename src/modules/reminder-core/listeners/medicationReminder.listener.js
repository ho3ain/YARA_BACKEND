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
var MedicationReminderListener_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.MedicationReminderListener = void 0;
const common_1 = require("@nestjs/common");
const event_emitter_1 = require("@nestjs/event-emitter");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const patient_entity_1 = require("../../../entities/user-profiles/patient.entity");
const notification_channel_enum_1 = require("../../notification/enums/notification-channel.enum");
const notificationCreator_service_1 = require("../../notification/services/notificationCreator.service");
let MedicationReminderListener = MedicationReminderListener_1 = class MedicationReminderListener {
    constructor(notificationCreator, patientRepo) {
        this.notificationCreator = notificationCreator;
        this.patientRepo = patientRepo;
        this.logger = new common_1.Logger(MedicationReminderListener_1.name);
    }
    async handleMedicationReminder(payload) {
        const patient = await this.patientRepo.findOne({
            where: { patient_id: payload.subject.patient_id },
            select: ['patient_id', 'user_id'],
        });
        if (!patient?.user_id) {
            this.logger.warn(`Medication reminder ${payload.reminderId} has no Patient account target`);
            return;
        }
        await this.notificationCreator.create({
            user_id: patient.user_id,
            custom_subject: 'Medication Reminder',
            custom_body: 'Time to take your medication.',
            channels: [notification_channel_enum_1.NotificationChannel.IN_APP, notification_channel_enum_1.NotificationChannel.PUSH],
            medication_plan_id: payload.entityId,
            metadata: {
                reminder_id: payload.reminderId,
                occurrence_id: payload.occurrence.occurrence_id,
                event_version: payload.version,
            },
        });
    }
};
exports.MedicationReminderListener = MedicationReminderListener;
__decorate([
    (0, event_emitter_1.OnEvent)('reminder.trigger.medication'),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", Promise)
], MedicationReminderListener.prototype, "handleMedicationReminder", null);
exports.MedicationReminderListener = MedicationReminderListener = MedicationReminderListener_1 = __decorate([
    (0, common_1.Injectable)(),
    __param(1, (0, typeorm_1.InjectRepository)(patient_entity_1.Patient)),
    __metadata("design:paramtypes", [notificationCreator_service_1.NotificationCreatorService,
        typeorm_2.Repository])
], MedicationReminderListener);
