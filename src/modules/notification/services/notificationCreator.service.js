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
exports.NotificationCreatorService = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const user_entity_1 = require("src/entities/auth/user.entity");
const patient_entity_1 = require("src/entities/user-profiles/patient.entity");
const notification_entity_1 = require("src/entities/notification/notification.entity");
const notification_template_entity_1 = require("src/entities/notification/notification-template.entity");
const notification_entity_2 = require("src/entities/notification/notification.entity");
const notification_channel_enum_1 = require("../enums/notification-channel.enum");
const notification_status_enum_1 = require("../enums/notification-status.enum");
const notificationPreferences_service_1 = require("./notificationPreferences.service");
const notificationProducer_service_1 = require("./notificationProducer.service");
const notificationRouting_service_1 = require("./notificationRouting.service");
/**
 * Notification Creator (NOT-001..006).
 *
 * Responsibilities:
 *   - Validate inputs.
 *   - Resolve Actor (User) and Subject (Patient) (NOT-004).
 *   - Enforce idempotency via `idempotency_key` (NOT-005).
 *   - Build canonical Notification rows with explicit FK references.
 *   - Hand off to the queue for atomic-claim dispatch.
 */
let NotificationCreatorService = class NotificationCreatorService {
    constructor(notificationRepository, templateRepository, userRepository, patientRepository, preferencesService, routingService, notificationProducer) {
        this.notificationRepository = notificationRepository;
        this.templateRepository = templateRepository;
        this.userRepository = userRepository;
        this.patientRepository = patientRepository;
        this.preferencesService = preferencesService;
        this.routingService = routingService;
        this.notificationProducer = notificationProducer;
    }
    async create(dto) {
        const { user_id, template_id, custom_subject, custom_body, channels, priority = notification_entity_2.NotificationPriority.MEDIUM, type = notification_entity_2.NotificationType.SYSTEM, metadata = null, patient_id = null, reminder_id = null, reminder_occurrence_id = null, medication_plan_id = null, patient_medication_id = null, symptom_plan_id = null, activity_plan_id = null, measurement_plan_id = null, idempotency_key = null, } = dto;
        const user = await this.userRepository.findOne({ where: { user_id } });
        if (!user) {
            throw new common_1.NotFoundException('User not found');
        }
        let patient = null;
        if (patient_id) {
            patient = await this.patientRepository.findOne({
                where: { patient_id },
            });
            if (!patient) {
                throw new common_1.NotFoundException('Patient not found');
            }
        }
        else if (type === notification_entity_2.NotificationType.REMINDER) {
            throw new common_1.BadRequestException('Clinical notifications (REMINDER) must reference a patient_id');
        }
        let template = null;
        if (template_id) {
            template = await this.templateRepository.findOne({
                where: { template_id },
            });
            if (!template) {
                throw new common_1.NotFoundException('Template not found');
            }
        }
        const templateChannels = template?.channels ?? [];
        const resolvedChannels = channels && channels.length ? channels : templateChannels;
        const finalChannels = [...new Set(resolvedChannels)];
        if (!finalChannels.length) {
            throw new common_1.BadRequestException('No channels specified');
        }
        const preferences = await this.preferencesService.getUserPreferences(user_id);
        const entities = [];
        for (const channel of finalChannels) {
            if (channel === notification_channel_enum_1.NotificationChannel.IN_APP) {
                // IN_APP: persist with status=PENDING (app will mark READ).
                const entity = this.notificationRepository.create({
                    user_id,
                    patient_id: patient?.patient_id ?? null,
                    template_id: template?.template_id ?? null,
                    custom_subject: custom_subject ?? template?.subject ?? null,
                    custom_body: custom_body ?? template?.body_template ?? null,
                    channel,
                    status: notification_status_enum_1.NotificationStatus.PENDING,
                    priority,
                    type,
                    metadata,
                    reminder_id,
                    reminder_occurrence_id,
                    medication_plan_id,
                    patient_medication_id,
                    symptom_plan_id,
                    activity_plan_id,
                    measurement_plan_id,
                    idempotency_key: idempotency_key
                        ? `${idempotency_key}-in_app`
                        : null,
                });
                entities.push(entity);
                continue;
            }
            const canDispatch = this.routingService.shouldDispatch(preferences, channel, priority, type);
            if (!canDispatch)
                continue;
            const entity = this.notificationRepository.create({
                user_id,
                patient_id: patient?.patient_id ?? null,
                template_id: template?.template_id ?? null,
                custom_subject: custom_subject ?? template?.subject ?? null,
                custom_body: custom_body ?? template?.body_template ?? null,
                channel,
                status: notification_status_enum_1.NotificationStatus.PENDING,
                priority,
                type,
                metadata,
                reminder_id,
                reminder_occurrence_id,
                medication_plan_id,
                patient_medication_id,
                symptom_plan_id,
                activity_plan_id,
                measurement_plan_id,
                idempotency_key: idempotency_key
                    ? `${idempotency_key}-${channel}`
                    : null,
            });
            entities.push(entity);
        }
        if (!entities.length)
            return [];
        // Idempotency: if any entity has an idempotency_key that already
        // exists, skip it.
        const filtered = [];
        for (const e of entities) {
            if (!e.idempotency_key) {
                filtered.push(e);
                continue;
            }
            const existing = await this.notificationRepository.findOne({
                where: { idempotency_key: e.idempotency_key },
            });
            if (!existing)
                filtered.push(e);
        }
        if (!filtered.length)
            return [];
        const saved = await this.notificationRepository.save(filtered);
        for (const notification of saved) {
            if (notification.channel !== notification_channel_enum_1.NotificationChannel.IN_APP) {
                await this.notificationProducer.enqueue(notification.notification_id);
            }
        }
        return saved;
    }
};
exports.NotificationCreatorService = NotificationCreatorService;
exports.NotificationCreatorService = NotificationCreatorService = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, typeorm_1.InjectRepository)(notification_entity_1.Notification)),
    __param(1, (0, typeorm_1.InjectRepository)(notification_template_entity_1.NotificationTemplate)),
    __param(2, (0, typeorm_1.InjectRepository)(user_entity_1.User)),
    __param(3, (0, typeorm_1.InjectRepository)(patient_entity_1.Patient)),
    __metadata("design:paramtypes", [typeorm_2.Repository,
        typeorm_2.Repository,
        typeorm_2.Repository,
        typeorm_2.Repository,
        notificationPreferences_service_1.NotificationPreferencesService,
        notificationRouting_service_1.NotificationRoutingService,
        notificationProducer_service_1.NotificationProducerService])
], NotificationCreatorService);
