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
exports.ActivityLog = void 0;
const typeorm_1 = require("typeorm");
const activity_log_status_enum_1 = require("../../modules/activities/enums/activity-log-status.enum");
const user_entity_1 = require("../auth/user.entity");
const patient_entity_1 = require("../user-profiles/patient.entity");
const activity_plan_entity_1 = require("./activity-plan.entity");
const activity_template_entity_1 = require("./activity-template.entity");
let ActivityLog = class ActivityLog {
};
exports.ActivityLog = ActivityLog;
__decorate([
    (0, typeorm_1.PrimaryGeneratedColumn)('uuid'),
    __metadata("design:type", String)
], ActivityLog.prototype, "id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', nullable: true }),
    __metadata("design:type", String)
], ActivityLog.prototype, "activity_plan_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', nullable: true }),
    __metadata("design:type", String)
], ActivityLog.prototype, "patient_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', nullable: true }),
    __metadata("design:type", String)
], ActivityLog.prototype, "recorded_by_user_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', nullable: true }),
    __metadata("design:type", String)
], ActivityLog.prototype, "profile_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', nullable: true }),
    __metadata("design:type", String)
], ActivityLog.prototype, "template_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'decimal', precision: 14, scale: 4, nullable: true }),
    __metadata("design:type", Number)
], ActivityLog.prototype, "value", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'varchar', length: 50, nullable: true }),
    __metadata("design:type", String)
], ActivityLog.prototype, "unit", void 0);
__decorate([
    (0, typeorm_1.Column)({
        type: 'enum',
        enum: activity_log_status_enum_1.ActivityLogStatus,
        default: activity_log_status_enum_1.ActivityLogStatus.DONE,
    }),
    __metadata("design:type", String)
], ActivityLog.prototype, "status", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'timestamptz', default: () => 'now()' }),
    __metadata("design:type", Date)
], ActivityLog.prototype, "logged_at", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => activity_plan_entity_1.ActivityPlan, { nullable: true, onDelete: 'SET NULL' }),
    (0, typeorm_1.JoinColumn)({ name: 'activity_plan_id' }),
    __metadata("design:type", activity_plan_entity_1.ActivityPlan)
], ActivityLog.prototype, "activity_plan", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => patient_entity_1.Patient, { nullable: true, onDelete: 'RESTRICT' }),
    (0, typeorm_1.JoinColumn)({ name: 'patient_id' }),
    __metadata("design:type", patient_entity_1.Patient)
], ActivityLog.prototype, "patient", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => user_entity_1.User, { nullable: true, onDelete: 'SET NULL' }),
    (0, typeorm_1.JoinColumn)({ name: 'recorded_by_user_id' }),
    __metadata("design:type", user_entity_1.User)
], ActivityLog.prototype, "recorded_by", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => activity_template_entity_1.ActivityTemplate, { nullable: true, onDelete: 'SET NULL' }),
    (0, typeorm_1.JoinColumn)({ name: 'template_id' }),
    __metadata("design:type", activity_template_entity_1.ActivityTemplate)
], ActivityLog.prototype, "template", void 0);
exports.ActivityLog = ActivityLog = __decorate([
    (0, typeorm_1.Entity)({ schema: 'activity', name: 'activity_logs' }),
    (0, typeorm_1.Index)(['patient_id', 'logged_at']),
    (0, typeorm_1.Index)(['activity_plan_id']),
    (0, typeorm_1.Index)(['profile_id'])
], ActivityLog);
