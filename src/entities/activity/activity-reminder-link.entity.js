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
exports.ActivityReminderLink = void 0;
const typeorm_1 = require("typeorm");
const reminder_entity_1 = require("../reminder/reminder.entity");
const activity_plan_entity_1 = require("./activity-plan.entity");
let ActivityReminderLink = class ActivityReminderLink {
};
exports.ActivityReminderLink = ActivityReminderLink;
__decorate([
    (0, typeorm_1.PrimaryGeneratedColumn)('uuid'),
    __metadata("design:type", String)
], ActivityReminderLink.prototype, "id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid' }),
    __metadata("design:type", String)
], ActivityReminderLink.prototype, "activity_plan_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid' }),
    __metadata("design:type", String)
], ActivityReminderLink.prototype, "reminder_id", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => activity_plan_entity_1.ActivityPlan, { onDelete: 'CASCADE' }),
    (0, typeorm_1.JoinColumn)({ name: 'activity_plan_id' }),
    __metadata("design:type", activity_plan_entity_1.ActivityPlan)
], ActivityReminderLink.prototype, "activity_plan", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => reminder_entity_1.Reminder, { onDelete: 'RESTRICT' }),
    (0, typeorm_1.JoinColumn)({ name: 'reminder_id' }),
    __metadata("design:type", reminder_entity_1.Reminder)
], ActivityReminderLink.prototype, "reminder", void 0);
exports.ActivityReminderLink = ActivityReminderLink = __decorate([
    (0, typeorm_1.Entity)({ schema: 'activity', name: 'activity_reminder_links' }),
    (0, typeorm_1.Index)('UQ_activity_reminder_link_plan', ['activity_plan_id'], { unique: true }),
    (0, typeorm_1.Index)(['reminder_id'])
], ActivityReminderLink);
