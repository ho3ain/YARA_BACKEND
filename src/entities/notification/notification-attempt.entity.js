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
exports.NotificationAttempt = void 0;
const typeorm_1 = require("typeorm");
const notification_entity_1 = require("./notification.entity");
const user_entity_1 = require("../auth/user.entity");
const patient_entity_1 = require("../user-profiles/patient.entity");
const reminder_entity_1 = require("../reminder/reminder.entity");
const reminder_occurrence_entity_1 = require("../reminder/reminder-occurrence.entity");
let NotificationAttempt = class NotificationAttempt {
};
exports.NotificationAttempt = NotificationAttempt;
__decorate([
    (0, typeorm_1.PrimaryColumn)({ type: 'uuid', default: () => 'uuid_generate_v4()' }),
    __metadata("design:type", String)
], NotificationAttempt.prototype, "attempt_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', name: 'notification_id' }),
    __metadata("design:type", String)
], NotificationAttempt.prototype, "notification_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'int', default: 1, name: 'attempt_number' }),
    __metadata("design:type", Number)
], NotificationAttempt.prototype, "attempt_number", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'varchar', length: 32 }),
    __metadata("design:type", String)
], NotificationAttempt.prototype, "channel", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'varchar', length: 64 }),
    __metadata("design:type", String)
], NotificationAttempt.prototype, "provider", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'varchar', length: 32, name: 'status' }),
    __metadata("design:type", String)
], NotificationAttempt.prototype, "status", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', nullable: true, name: 'claim_token' }),
    __metadata("design:type", String)
], NotificationAttempt.prototype, "claim_token", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'timestamptz', nullable: true, name: 'claimed_at' }),
    __metadata("design:type", Date)
], NotificationAttempt.prototype, "claimed_at", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'timestamptz', nullable: true, name: 'claim_expires_at' }),
    __metadata("design:type", Date)
], NotificationAttempt.prototype, "claim_expires_at", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'timestamptz', nullable: true }),
    __metadata("design:type", Date)
], NotificationAttempt.prototype, "started_at", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'timestamptz', nullable: true }),
    __metadata("design:type", Date)
], NotificationAttempt.prototype, "finished_at", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'int', default: 0, name: 'latency_ms' }),
    __metadata("design:type", Number)
], NotificationAttempt.prototype, "latency_ms", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'text', nullable: true, name: 'error_message' }),
    __metadata("design:type", String)
], NotificationAttempt.prototype, "error_message", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'varchar', length: 64, nullable: true, name: 'error_code' }),
    __metadata("design:type", String)
], NotificationAttempt.prototype, "error_code", void 0);
__decorate([
    (0, typeorm_1.Column)({
        type: 'varchar',
        length: 200,
        nullable: true,
        name: 'idempotency_key',
    }),
    __metadata("design:type", String)
], NotificationAttempt.prototype, "idempotency_key", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'jsonb', nullable: true, name: 'provider_response' }),
    __metadata("design:type", Object)
], NotificationAttempt.prototype, "provider_response", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', name: 'user_id' }),
    __metadata("design:type", String)
], NotificationAttempt.prototype, "user_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', nullable: true, name: 'patient_id' }),
    __metadata("design:type", String)
], NotificationAttempt.prototype, "patient_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', nullable: true, name: 'reminder_id' }),
    __metadata("design:type", String)
], NotificationAttempt.prototype, "reminder_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', nullable: true, name: 'reminder_occurrence_id' }),
    __metadata("design:type", String)
], NotificationAttempt.prototype, "reminder_occurrence_id", void 0);
__decorate([
    (0, typeorm_1.CreateDateColumn)({ type: 'timestamptz' }),
    __metadata("design:type", Date)
], NotificationAttempt.prototype, "created_at", void 0);
__decorate([
    (0, typeorm_1.UpdateDateColumn)({ type: 'timestamptz' }),
    __metadata("design:type", Date)
], NotificationAttempt.prototype, "updated_at", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => notification_entity_1.Notification, (notification) => notification.attempts, {
        onDelete: 'RESTRICT',
    }),
    (0, typeorm_1.JoinColumn)({ name: 'notification_id' }),
    __metadata("design:type", notification_entity_1.Notification)
], NotificationAttempt.prototype, "notification", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => user_entity_1.User, { onDelete: 'CASCADE' }),
    (0, typeorm_1.JoinColumn)({ name: 'user_id' }),
    __metadata("design:type", user_entity_1.User)
], NotificationAttempt.prototype, "user", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => patient_entity_1.Patient, { onDelete: 'CASCADE', nullable: true }),
    (0, typeorm_1.JoinColumn)({ name: 'patient_id' }),
    __metadata("design:type", patient_entity_1.Patient)
], NotificationAttempt.prototype, "patient", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => reminder_entity_1.Reminder, { onDelete: 'SET NULL', nullable: true }),
    (0, typeorm_1.JoinColumn)({ name: 'reminder_id' }),
    __metadata("design:type", reminder_entity_1.Reminder)
], NotificationAttempt.prototype, "reminder", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => reminder_occurrence_entity_1.ReminderOccurrence, {
        onDelete: 'SET NULL',
        nullable: true,
    }),
    (0, typeorm_1.JoinColumn)({ name: 'reminder_occurrence_id' }),
    __metadata("design:type", reminder_occurrence_entity_1.ReminderOccurrence)
], NotificationAttempt.prototype, "reminder_occurrence", void 0);
exports.NotificationAttempt = NotificationAttempt = __decorate([
    (0, typeorm_1.Entity)({ schema: 'notification', name: 'notification_attempts' }),
    (0, typeorm_1.Index)(['notification_id']),
    (0, typeorm_1.Index)(['status', 'created_at']),
    (0, typeorm_1.Index)(['provider']),
    (0, typeorm_1.Index)(['channel']),
    (0, typeorm_1.Index)(['patient_id']),
    (0, typeorm_1.Index)(['reminder_id']),
    (0, typeorm_1.Index)(['reminder_occurrence_id']),
    (0, typeorm_1.Index)(['claim_token']),
    (0, typeorm_1.Index)(['claimed_at']),
    (0, typeorm_1.Unique)('UQ_notification_attempt_idempotency_key', ['idempotency_key']),
    (0, typeorm_1.Check)('CHK_notification_attempt_status', `"status" IN ('CLAIMED','PROCESSING','PROVIDER_ACCEPTED','DELIVERED','REJECTED','FAILED','DEAD_LETTERED')`),
    (0, typeorm_1.Check)('CHK_notification_attempt_attempt_positive', '"attempt_number" >= 1'),
    (0, typeorm_1.Check)('CHK_notification_attempt_latency_nonneg', '"latency_ms" >= 0')
], NotificationAttempt);
