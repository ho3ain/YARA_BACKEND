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
exports.SymptomReminderLink = void 0;
const typeorm_1 = require("typeorm");
const reminder_entity_1 = require("../reminder/reminder.entity");
const symptomPlan_entity_1 = require("./symptomPlan.entity");
/**
 * Canonical 1:1 link between a SymptomPlan and its canonical Reminder.
 * Mirrors ActivityReminderLink so that Symptom/Mood uses the same
 * ReminderCore integration pattern.
 */
let SymptomReminderLink = class SymptomReminderLink {
};
exports.SymptomReminderLink = SymptomReminderLink;
__decorate([
    (0, typeorm_1.PrimaryGeneratedColumn)('uuid'),
    __metadata("design:type", String)
], SymptomReminderLink.prototype, "id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', name: 'plan_id' }),
    __metadata("design:type", String)
], SymptomReminderLink.prototype, "plan_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', name: 'reminder_id' }),
    __metadata("design:type", String)
], SymptomReminderLink.prototype, "reminder_id", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => symptomPlan_entity_1.SymptomPlan, { onDelete: 'CASCADE' }),
    (0, typeorm_1.JoinColumn)({ name: 'plan_id' }),
    __metadata("design:type", symptomPlan_entity_1.SymptomPlan)
], SymptomReminderLink.prototype, "plan", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => reminder_entity_1.Reminder, { onDelete: 'RESTRICT' }),
    (0, typeorm_1.JoinColumn)({ name: 'reminder_id' }),
    __metadata("design:type", reminder_entity_1.Reminder)
], SymptomReminderLink.prototype, "reminder", void 0);
exports.SymptomReminderLink = SymptomReminderLink = __decorate([
    (0, typeorm_1.Entity)({ schema: 'symptom', name: 'symptom_reminder_links' }),
    (0, typeorm_1.Unique)('UQ_symptom_reminder_link_plan', ['plan_id']),
    (0, typeorm_1.Index)(['reminder_id'])
], SymptomReminderLink);
