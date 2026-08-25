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
exports.SymptomPlan = exports.SymptomFrequencyType = void 0;
const typeorm_1 = require("typeorm");
const symptomPlanItem_entity_1 = require("./symptomPlanItem.entity");
const symptomLog_entity_1 = require("./symptomLog.entity");
const patient_entity_1 = require("../user-profiles/patient.entity");
const user_entity_1 = require("../auth/user.entity");
var SymptomFrequencyType;
(function (SymptomFrequencyType) {
    SymptomFrequencyType["DAILY"] = "DAILY";
    SymptomFrequencyType["EVERY_X_DAYS"] = "EVERY_X_DAYS";
    SymptomFrequencyType["WEEKLY_DAYS"] = "WEEKLY_DAYS";
    SymptomFrequencyType["AS_NEEDED"] = "AS_NEEDED";
})(SymptomFrequencyType || (exports.SymptomFrequencyType = SymptomFrequencyType = {}));
let SymptomPlan = class SymptomPlan {
};
exports.SymptomPlan = SymptomPlan;
__decorate([
    (0, typeorm_1.PrimaryColumn)({ type: 'uuid', default: () => 'uuid_generate_v4()' }),
    __metadata("design:type", String)
], SymptomPlan.prototype, "plan_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', name: 'patient_id' }),
    __metadata("design:type", String)
], SymptomPlan.prototype, "patient_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', name: 'created_by_user_id' }),
    __metadata("design:type", String)
], SymptomPlan.prototype, "created_by_user_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', nullable: true }),
    __metadata("design:type", String)
], SymptomPlan.prototype, "user_id", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', nullable: true }),
    __metadata("design:type", String)
], SymptomPlan.prototype, "profile_id", void 0);
__decorate([
    (0, typeorm_1.Column)({
        type: 'enum',
        enum: SymptomFrequencyType,
    }),
    __metadata("design:type", String)
], SymptomPlan.prototype, "frequency_type", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'json', nullable: true }),
    __metadata("design:type", Object)
], SymptomPlan.prototype, "frequency_config", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'int', nullable: true, name: 'default_baseline' }),
    __metadata("design:type", Number)
], SymptomPlan.prototype, "default_baseline", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'int', nullable: true, name: 'cycle_on_days' }),
    __metadata("design:type", Number)
], SymptomPlan.prototype, "cycle_on_days", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'int', nullable: true, name: 'cycle_off_days' }),
    __metadata("design:type", Number)
], SymptomPlan.prototype, "cycle_off_days", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'varchar', length: 100, nullable: true, name: 'timezone' }),
    __metadata("design:type", String)
], SymptomPlan.prototype, "timezone", void 0);
__decorate([
    (0, typeorm_1.Column)({ default: true }),
    __metadata("design:type", Boolean)
], SymptomPlan.prototype, "active", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'date' }),
    __metadata("design:type", String)
], SymptomPlan.prototype, "start_date", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'date', nullable: true }),
    __metadata("design:type", String)
], SymptomPlan.prototype, "end_date", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', nullable: true, name: 'legacy_source' }),
    __metadata("design:type", String)
], SymptomPlan.prototype, "legacy_source", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'uuid', nullable: true, name: 'legacy_source_id' }),
    __metadata("design:type", String)
], SymptomPlan.prototype, "legacy_source_id", void 0);
__decorate([
    (0, typeorm_1.CreateDateColumn)(),
    __metadata("design:type", Date)
], SymptomPlan.prototype, "created_at", void 0);
__decorate([
    (0, typeorm_1.UpdateDateColumn)(),
    __metadata("design:type", Date)
], SymptomPlan.prototype, "updated_at", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => patient_entity_1.Patient, { onDelete: 'RESTRICT' }),
    (0, typeorm_1.JoinColumn)({ name: 'patient_id' }),
    __metadata("design:type", patient_entity_1.Patient)
], SymptomPlan.prototype, "patient", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => user_entity_1.User, { onDelete: 'SET NULL' }),
    (0, typeorm_1.JoinColumn)({ name: 'created_by_user_id' }),
    __metadata("design:type", user_entity_1.User)
], SymptomPlan.prototype, "created_by", void 0);
__decorate([
    (0, typeorm_1.OneToMany)(() => symptomPlanItem_entity_1.SymptomPlanItem, (item) => item.plan, {
        cascade: true,
    }),
    __metadata("design:type", Array)
], SymptomPlan.prototype, "items", void 0);
__decorate([
    (0, typeorm_1.OneToMany)(() => symptomLog_entity_1.SymptomLog, (log) => log.plan),
    __metadata("design:type", Array)
], SymptomPlan.prototype, "logs", void 0);
exports.SymptomPlan = SymptomPlan = __decorate([
    (0, typeorm_1.Entity)({ schema: 'symptom', name: 'symptom_plans' }),
    (0, typeorm_1.Index)(['patient_id']),
    (0, typeorm_1.Index)(['created_by_user_id']),
    (0, typeorm_1.Index)(['patient_id', 'active']),
    (0, typeorm_1.Check)('CHK_symptom_plan_baseline_range', '"default_baseline" IS NULL OR ("default_baseline" >= 0 AND "default_baseline" <= 10)'),
    (0, typeorm_1.Check)('CHK_symptom_plan_cycle_on_days', '"cycle_on_days" IS NULL OR "cycle_on_days" > 0'),
    (0, typeorm_1.Check)('CHK_symptom_plan_cycle_off_days', '"cycle_off_days" IS NULL OR "cycle_off_days" > 0')
], SymptomPlan);
