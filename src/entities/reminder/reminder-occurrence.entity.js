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
exports.ReminderOccurrence = void 0;
const typeorm_1 = require("typeorm");
const reminder_occurrence_status_enum_1 = require("../../modules/reminder-core/enums/reminder-occurrence-status.enum");
const user_entity_1 = require("../auth/user.entity");
const patient_entity_1 = require("../user-profiles/patient.entity");
const reminder_entity_1 = require("./reminder.entity");
let ReminderOccurrence = class ReminderOccurrence {
};
exports.ReminderOccurrence = ReminderOccurrence;
__decorate([
    (0, typeorm_1.PrimaryGeneratedColumn)('uuid'),
    __metadata("design:type", String)
], ReminderOccurrence.prototype, "occurrence_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid' }),
    __metadata("design:type", String)
], ReminderOccurrence.prototype, "reminder_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid' }),
    __metadata("design:type", String)
], ReminderOccurrence.prototype, "patient_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'timestamptz' }),
    __metadata("design:type", Date)
], ReminderOccurrence.prototype, "due_at", void 0);
__decorate([
    (0, typeorm_1.Column)({
        type: 'varchar',
        length: 30,
        default: reminder_occurrence_status_enum_1.ReminderOccurrenceStatus.DUE,
    }),
    __metadata("design:type", String)
], ReminderOccurrence.prototype, "status", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'timestamptz', nullable: true }),
    __metadata("design:type", Date)
], ReminderOccurrence.prototype, "actioned_at", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', nullable: true }),
    __metadata("design:type", String)
], ReminderOccurrence.prototype, "actioned_by_user_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'text', nullable: true }),
    __metadata("design:type", String)
], ReminderOccurrence.prototype, "action_reason", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', nullable: true }),
    __metadata("design:type", String)
], ReminderOccurrence.prototype, "claim_token", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'timestamptz', nullable: true }),
    __metadata("design:type", Date)
], ReminderOccurrence.prototype, "claimed_at", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'timestamptz', nullable: true }),
    __metadata("design:type", Date)
], ReminderOccurrence.prototype, "dispatched_at", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'timestamptz', nullable: true }),
    __metadata("design:type", Date)
], ReminderOccurrence.prototype, "delivery_failed_at", void 0);
__decorate([
    (0, typeorm_1.CreateDateColumn)(),
    __metadata("design:type", Date)
], ReminderOccurrence.prototype, "created_at", void 0);
__decorate([
    (0, typeorm_1.UpdateDateColumn)(),
    __metadata("design:type", Date)
], ReminderOccurrence.prototype, "updated_at", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => reminder_entity_1.Reminder, { onDelete: 'RESTRICT' }),
    (0, typeorm_1.JoinColumn)({ name: 'reminder_id' }),
    __metadata("design:type", reminder_entity_1.Reminder)
], ReminderOccurrence.prototype, "reminder", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => patient_entity_1.Patient, { onDelete: 'RESTRICT' }),
    (0, typeorm_1.JoinColumn)({ name: 'patient_id' }),
    __metadata("design:type", patient_entity_1.Patient)
], ReminderOccurrence.prototype, "patient", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => user_entity_1.User, { nullable: true, onDelete: 'SET NULL' }),
    (0, typeorm_1.JoinColumn)({ name: 'actioned_by_user_id' }),
    __metadata("design:type", user_entity_1.User)
], ReminderOccurrence.prototype, "actioned_by", void 0);
exports.ReminderOccurrence = ReminderOccurrence = __decorate([
    (0, typeorm_1.Entity)({ schema: 'reminder', name: 'reminder_occurrences' }),
    (0, typeorm_1.Index)('UQ_reminder_occurrence_due', ['reminder_id', 'due_at'], {
        unique: true,
    }),
    (0, typeorm_1.Index)(['patient_id', 'due_at']),
    (0, typeorm_1.Index)(['status', 'due_at']),
    (0, typeorm_1.Index)(['claim_token'])
], ReminderOccurrence);
