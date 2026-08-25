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
exports.Notification = exports.NotificationType = exports.NotificationPriority = void 0;
const typeorm_1 = require("typeorm");
const user_entity_1 = require("../auth/user.entity");
const patient_entity_1 = require("../user-profiles/patient.entity");
const notification_template_entity_1 = require("./notification-template.entity");
const notification_attempt_entity_1 = require("./notification-attempt.entity");
const notification_channel_enum_1 = require("../../modules/notification/enums/notification-channel.enum");
const notification_status_enum_1 = require("../../modules/notification/enums/notification-status.enum");
var NotificationPriority;
(function (NotificationPriority) {
    NotificationPriority["LOW"] = "LOW";
    NotificationPriority["MEDIUM"] = "MEDIUM";
    NotificationPriority["HIGH"] = "HIGH";
    NotificationPriority["URGENT"] = "URGENT";
})(NotificationPriority || (exports.NotificationPriority = NotificationPriority = {}));
var NotificationType;
(function (NotificationType) {
    NotificationType["REMINDER"] = "REMINDER";
    NotificationType["ESCALATION"] = "ESCALATION";
    NotificationType["SYSTEM"] = "SYSTEM";
    NotificationType["MARKETING"] = "MARKETING";
})(NotificationType || (exports.NotificationType = NotificationType = {}));
/**
 * Canonical Notification entity (NOT-003, NOT-004).
 *
 * Notification is a downstream consumer of Reminder Core, Medication,
 * Symptom, Activity, and other domains. It references those domains
 * via explicit optional FK columns (no polymorphism).
 *
 * Ownership:
 *   - `user_id` (Actor): the recipient's User record.
 *   - `patient_id` (Subject): the Patient whose health event triggered
 *     this notification. Required for clinical notifications, optional
 *     for system/marketing notifications.
 *
 * The `user_id` and `patient_id` are NOT enforced equal: a Caregiver may
 * receive a notification about a Patient they have access to.
 *
 * Reminder/Medication references:
 *   - `reminder_id`         → reminder that triggered the notification
 *   - `reminder_occurrence_id` → the specific occurrence
 *   - `medication_plan_id`  → optional medication context
 *   - `patient_medication_id` → optional medication instance
 */
let Notification = class Notification {
};
exports.Notification = Notification;
__decorate([
    (0, typeorm_1.PrimaryColumn)({ type: 'uuid', default: () => 'uuid_generate_v4()' }),
    __metadata("design:type", String)
], Notification.prototype, "notification_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', name: 'user_id' }),
    __metadata("design:type", String)
], Notification.prototype, "user_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', nullable: true, name: 'patient_id' }),
    __metadata("design:type", String)
], Notification.prototype, "patient_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', nullable: true, name: 'template_id' }),
    __metadata("design:type", String)
], Notification.prototype, "template_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'varchar', length: 255, nullable: true }),
    __metadata("design:type", String)
], Notification.prototype, "custom_subject", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'text', nullable: true }),
    __metadata("design:type", String)
], Notification.prototype, "custom_body", void 0);
__decorate([
    (0, typeorm_1.Column)({
        type: 'enum',
        enum: notification_channel_enum_1.NotificationChannel,
    }),
    __metadata("design:type", String)
], Notification.prototype, "channel", void 0);
__decorate([
    (0, typeorm_1.Column)({
        type: 'enum',
        enum: notification_status_enum_1.NotificationStatus,
        default: notification_status_enum_1.NotificationStatus.PENDING,
    }),
    __metadata("design:type", String)
], Notification.prototype, "status", void 0);
__decorate([
    (0, typeorm_1.Column)({
        type: 'enum',
        enum: NotificationPriority,
        default: NotificationPriority.MEDIUM,
    }),
    __metadata("design:type", String)
], Notification.prototype, "priority", void 0);
__decorate([
    (0, typeorm_1.Column)({
        type: 'enum',
        enum: NotificationType,
        default: NotificationType.SYSTEM,
    }),
    __metadata("design:type", String)
], Notification.prototype, "type", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'jsonb', nullable: true }),
    __metadata("design:type", Object)
], Notification.prototype, "metadata", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'timestamptz', nullable: true }),
    __metadata("design:type", Date)
], Notification.prototype, "sent_at", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'timestamptz', nullable: true }),
    __metadata("design:type", Date)
], Notification.prototype, "delivered_at", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'timestamptz', nullable: true }),
    __metadata("design:type", Date)
], Notification.prototype, "read_at", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', nullable: true, name: 'reminder_id' }),
    __metadata("design:type", String)
], Notification.prototype, "reminder_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', nullable: true, name: 'reminder_occurrence_id' }),
    __metadata("design:type", String)
], Notification.prototype, "reminder_occurrence_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', nullable: true, name: 'medication_plan_id' }),
    __metadata("design:type", String)
], Notification.prototype, "medication_plan_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', nullable: true, name: 'patient_medication_id' }),
    __metadata("design:type", String)
], Notification.prototype, "patient_medication_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', nullable: true, name: 'symptom_plan_id' }),
    __metadata("design:type", String)
], Notification.prototype, "symptom_plan_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', nullable: true, name: 'activity_plan_id' }),
    __metadata("design:type", String)
], Notification.prototype, "activity_plan_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', nullable: true, name: 'measurement_plan_id' }),
    __metadata("design:type", String)
], Notification.prototype, "measurement_plan_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'int', default: 0 }),
    __metadata("design:type", Number)
], Notification.prototype, "retry_count", void 0);
__decorate([
    (0, typeorm_1.Column)({
        type: 'varchar',
        length: 200,
        nullable: true,
        name: 'idempotency_key',
    }),
    __metadata("design:type", String)
], Notification.prototype, "idempotency_key", void 0);
__decorate([
    (0, typeorm_1.CreateDateColumn)({ type: 'timestamptz' }),
    __metadata("design:type", Date)
], Notification.prototype, "created_at", void 0);
__decorate([
    (0, typeorm_1.UpdateDateColumn)({ type: 'timestamptz' }),
    __metadata("design:type", Date)
], Notification.prototype, "updated_at", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => user_entity_1.User, { onDelete: 'CASCADE' }),
    (0, typeorm_1.JoinColumn)({ name: 'user_id' }),
    __metadata("design:type", user_entity_1.User)
], Notification.prototype, "user", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => patient_entity_1.Patient, { onDelete: 'CASCADE', nullable: true }),
    (0, typeorm_1.JoinColumn)({ name: 'patient_id' }),
    __metadata("design:type", patient_entity_1.Patient)
], Notification.prototype, "patient", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => notification_template_entity_1.NotificationTemplate, {
        onDelete: 'SET NULL',
        nullable: true,
    }),
    (0, typeorm_1.JoinColumn)({ name: 'template_id' }),
    __metadata("design:type", notification_template_entity_1.NotificationTemplate)
], Notification.prototype, "template", void 0);
__decorate([
    (0, typeorm_1.OneToMany)(() => notification_attempt_entity_1.NotificationAttempt, (attempt) => attempt.notification),
    __metadata("design:type", Array)
], Notification.prototype, "attempts", void 0);
exports.Notification = Notification = __decorate([
    (0, typeorm_1.Entity)({ schema: 'notification', name: 'notifications' }),
    (0, typeorm_1.Index)(['user_id']),
    (0, typeorm_1.Index)(['patient_id']),
    (0, typeorm_1.Index)(['status', 'created_at']),
    (0, typeorm_1.Index)(['reminder_id']),
    (0, typeorm_1.Index)(['reminder_occurrence_id']),
    (0, typeorm_1.Index)(['medication_plan_id']),
    (0, typeorm_1.Index)(['patient_medication_id']),
    (0, typeorm_1.Index)(['priority']),
    (0, typeorm_1.Index)(['channel', 'status']),
    (0, typeorm_1.Check)('CHK_notification_patient_or_system', '"patient_id" IS NOT NULL OR "type" IN (\'SYSTEM\', \'MARKETING\')')
], Notification);
