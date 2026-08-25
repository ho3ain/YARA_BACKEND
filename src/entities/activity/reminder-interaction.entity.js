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
exports.ReminderInteraction = void 0;
const typeorm_1 = require("typeorm");
const reminder_occurrence_entity_1 = require("../reminder/reminder-occurrence.entity");
const reminder_entity_1 = require("../reminder/reminder.entity");
const patient_entity_1 = require("../user-profiles/patient.entity");
const activity_plan_entity_1 = require("./activity-plan.entity");
let ReminderInteraction = class ReminderInteraction {
};
exports.ReminderInteraction = ReminderInteraction;
__decorate([
    (0, typeorm_1.PrimaryGeneratedColumn)('uuid'),
    __metadata("design:type", String)
], ReminderInteraction.prototype, "id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid' }),
    __metadata("design:type", String)
], ReminderInteraction.prototype, "reminder_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', nullable: true }),
    __metadata("design:type", String)
], ReminderInteraction.prototype, "reminder_occurrence_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid' }),
    __metadata("design:type", String)
], ReminderInteraction.prototype, "activity_plan_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', nullable: true }),
    __metadata("design:type", String)
], ReminderInteraction.prototype, "patient_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', nullable: true }),
    __metadata("design:type", String)
], ReminderInteraction.prototype, "profile_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'timestamptz' }),
    __metadata("design:type", Date)
], ReminderInteraction.prototype, "scheduled_at", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'timestamptz', nullable: true }),
    __metadata("design:type", Date)
], ReminderInteraction.prototype, "responded_at", void 0);
__decorate([
    (0, typeorm_1.Column)({ default: false }),
    __metadata("design:type", Boolean)
], ReminderInteraction.prototype, "completed", void 0);
__decorate([
    (0, typeorm_1.Column)({ default: false }),
    __metadata("design:type", Boolean)
], ReminderInteraction.prototype, "ignored", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => reminder_entity_1.Reminder, { onDelete: 'RESTRICT' }),
    (0, typeorm_1.JoinColumn)({ name: 'reminder_id' }),
    __metadata("design:type", reminder_entity_1.Reminder)
], ReminderInteraction.prototype, "reminder", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => reminder_occurrence_entity_1.ReminderOccurrence, { nullable: true, onDelete: 'SET NULL' }),
    (0, typeorm_1.JoinColumn)({ name: 'reminder_occurrence_id' }),
    __metadata("design:type", reminder_occurrence_entity_1.ReminderOccurrence)
], ReminderInteraction.prototype, "reminder_occurrence", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => activity_plan_entity_1.ActivityPlan, { onDelete: 'RESTRICT' }),
    (0, typeorm_1.JoinColumn)({ name: 'activity_plan_id' }),
    __metadata("design:type", activity_plan_entity_1.ActivityPlan)
], ReminderInteraction.prototype, "activity_plan", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => patient_entity_1.Patient, { nullable: true, onDelete: 'RESTRICT' }),
    (0, typeorm_1.JoinColumn)({ name: 'patient_id' }),
    __metadata("design:type", patient_entity_1.Patient)
], ReminderInteraction.prototype, "patient", void 0);
exports.ReminderInteraction = ReminderInteraction = __decorate([
    (0, typeorm_1.Entity)({ schema: 'activity', name: 'reminder_interactions' }),
    (0, typeorm_1.Index)(['reminder_id']),
    (0, typeorm_1.Index)(['reminder_occurrence_id']),
    (0, typeorm_1.Index)(['activity_plan_id'])
], ReminderInteraction);
