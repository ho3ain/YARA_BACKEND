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
exports.ActivityDailyStats = void 0;
const typeorm_1 = require("typeorm");
const patient_entity_1 = require("../user-profiles/patient.entity");
const activity_plan_entity_1 = require("./activity-plan.entity");
let ActivityDailyStats = class ActivityDailyStats {
};
exports.ActivityDailyStats = ActivityDailyStats;
__decorate([
    (0, typeorm_1.PrimaryGeneratedColumn)('uuid'),
    __metadata("design:type", String)
], ActivityDailyStats.prototype, "id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', nullable: true }),
    __metadata("design:type", String)
], ActivityDailyStats.prototype, "patient_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid' }),
    __metadata("design:type", String)
], ActivityDailyStats.prototype, "activity_plan_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'date' }),
    __metadata("design:type", String)
], ActivityDailyStats.prototype, "date", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'varchar', length: 100, default: 'UTC' }),
    __metadata("design:type", String)
], ActivityDailyStats.prototype, "timezone", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'decimal', precision: 14, scale: 4, default: 0 }),
    __metadata("design:type", Number)
], ActivityDailyStats.prototype, "total_value", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'int', default: 0 }),
    __metadata("design:type", Number)
], ActivityDailyStats.prototype, "completion_count", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'int', default: 0 }),
    __metadata("design:type", Number)
], ActivityDailyStats.prototype, "skipped_count", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'int', default: 0 }),
    __metadata("design:type", Number)
], ActivityDailyStats.prototype, "missed_count", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'int', default: 0 }),
    __metadata("design:type", Number)
], ActivityDailyStats.prototype, "expected_count", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'boolean', default: false }),
    __metadata("design:type", Boolean)
], ActivityDailyStats.prototype, "completed", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => patient_entity_1.Patient, { nullable: true, onDelete: 'RESTRICT' }),
    (0, typeorm_1.JoinColumn)({ name: 'patient_id' }),
    __metadata("design:type", patient_entity_1.Patient)
], ActivityDailyStats.prototype, "patient", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => activity_plan_entity_1.ActivityPlan, { onDelete: 'RESTRICT' }),
    (0, typeorm_1.JoinColumn)({ name: 'activity_plan_id' }),
    __metadata("design:type", activity_plan_entity_1.ActivityPlan)
], ActivityDailyStats.prototype, "activity_plan", void 0);
exports.ActivityDailyStats = ActivityDailyStats = __decorate([
    (0, typeorm_1.Entity)({ schema: 'activity', name: 'activity_daily_stats' }),
    (0, typeorm_1.Index)('UQ_activity_daily_stats_patient_plan_date', ['patient_id', 'activity_plan_id', 'date'], { unique: true })
], ActivityDailyStats);
